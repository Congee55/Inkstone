// SPDX-License-Identifier: GPL-3.0-only
package io.github.congee55.inkstone.android;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.AtomicFile;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.TextView;
import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebViewAssetLoader;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

/** Local-first Android surface; WebView offline, only allowlisted native operations. */
public final class MainActivity extends Activity {
    private static final String ORIGIN = "https://appassets.androidplatform.net";
    private static final String ENTRY = ORIGIN + "/assets/index.html";
    private static final String BRIDGE = "InkstoneAndroid";
    private static final int MAX_TEXT_BYTES = 4 * 1024 * 1024;
    private static final int MAX_EXPORT_BYTES = 12 * 1024 * 1024;
    private static final int PICK_IMPORT = 201;
    private static final int PICK_EXPORT = 202;
    private static final int PICK_WEB = 203;
    private static final int PICK_STORAGE = 204;
    private static final int PICK_SYNC_TREE = 205;
    private static final int REQUEST_QR_CAMERA = 206;
    private android.webkit.PermissionRequest cameraRequest;
    private volatile Uri syncTree;
    private FrameLayout host;
    private WebView web;
    private boolean entryReady;
    private boolean editorSelectionScope;
    private volatile boolean foreground;
    private final DriveAuthorization driveAuthorization=new DriveAuthorization();
    private volatile int foregroundEpoch;
    private boolean nativeImeVisible;
    private Boolean lastImeSent;
    private float touchX, touchY;
    private boolean tapCandidate;
    private long editorTapUptime = -1;
    private static final int SYSTEM_SURFACE = Color.rgb(249, 247, 253);
    private static final int DARK_SYSTEM_SURFACE = Color.rgb(23, 23, 29);
    private static final String OBSERVE_THEME = """
        (()=>{if(window.InkstoneAndroidThemeHosted)return;
          window.InkstoneAndroidThemeHosted=true;
          const root=document.documentElement;
          const scheme=matchMedia('(prefers-color-scheme:dark)');
          let last;
          const send=()=>{const theme=root.dataset.theme;
            const dark=theme==='dark'||(theme==='system'&&scheme.matches);
            if(dark===last)return;
            last=dark;
            window.InkstoneAndroid.postMessage(JSON.stringify({id:'system-theme',op:'systemTheme',dark}));
          };
          new MutationObserver(send).observe(root,{attributes:true,attributeFilter:['data-theme']});
          if(scheme.addEventListener)scheme.addEventListener('change',send);else scheme.addListener(send);
          send();
        })();
        """;
    private AtomicFile draft;
    private Picker picker;
    private ValueCallback<Uri[]> webPicker;
    private boolean hadPickerOnRecreate;
    private ThreadPoolExecutor io;
    private ThreadPoolExecutor networkIo;
    private ThreadPoolExecutor syncIo,mediaIo35;
    private MobileNetwork mobileNetwork;
    private MobileAi mobileAi;
    private MobileShareCredential shareCredential;
    private MobileManualSyncCredential manualSyncCredential;
    private MobileStorage storage;
    private MobileSyncAuto mobileSyncAuto;
    private boolean darkSystem;
    private static final class Picker {
        final int code;
        final String id;
        final JavaScriptReplyProxy reply;
        final byte[] bytes;
        final String category;
        Picker(int code, String id, JavaScriptReplyProxy reply, byte[] bytes) {
            this(code, id, reply, bytes, "");
        }
        Picker(int code, String id, JavaScriptReplyProxy reply, byte[] bytes, String category) {
            this.code = code;
            this.id = id;
            this.reply = reply;
            this.bytes = bytes;
            this.category = category;
        }
    }

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);ColdSavedNotes.editorStarting();
        host = new EditorSelectionHost(this, () -> entryReady && editorSelectionScope);
        host.setBackgroundColor(SYSTEM_SURFACE);
        setContentView(host);
        configureInsets();
        hadPickerOnRecreate = state != null && state.getBoolean("pickerInFlight");
        draft = new AtomicFile(new File(getFilesDir(), "preview-draft.json"));
        io = new ThreadPoolExecutor(1, 1, 0, TimeUnit.SECONDS, new ArrayBlockingQueue<>(16));
        networkIo = new ThreadPoolExecutor(1, 1, 0, TimeUnit.SECONDS, new ArrayBlockingQueue<>(4));
        syncIo = new ThreadPoolExecutor(1, 1, 0, TimeUnit.SECONDS, new ArrayBlockingQueue<>(4));
        mobileNetwork = new MobileNetwork(this);
        mobileAi = new MobileAi(this);
        shareCredential = new MobileShareCredential(this);
        manualSyncCredential = new MobileManualSyncCredential(this);
        storage = new MobileStorage(this);
        mediaIo35=new ThreadPoolExecutor(1,1,0,TimeUnit.SECONDS,new ArrayBlockingQueue<>(3));
        mobileSyncAuto = new MobileSyncAuto(this);
        openEditor();
    }

    @SuppressWarnings("deprecation")
    private void applySystemTheme(boolean dark) {
        darkSystem = dark;
        int surface = dark ? DARK_SYSTEM_SURFACE : SYSTEM_SURFACE;
        host.setBackgroundColor(surface);
        getWindow().setStatusBarColor(surface);
        getWindow().setNavigationBarColor(surface);
        if (Build.VERSION.SDK_INT >= 30) {
            android.view.WindowInsetsController controller = getWindow().getInsetsController();
            if (controller != null) {
                int contrast = android.view.WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                    | android.view.WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                controller.setSystemBarsAppearance(dark ? 0 : contrast, contrast);
            }
        } else {
            android.view.View decor = getWindow().getDecorView();
            int contrast = android.view.View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | android.view.View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            decor.setSystemUiVisibility((decor.getSystemUiVisibility() & ~contrast) | (dark ? 0 : contrast));
        }
    }

    @SuppressWarnings("deprecation")
    private void configureInsets() {
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            host.setOnApplyWindowInsetsListener((v, insets) -> {
                int handled = WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime();
                // Android returns the maximum per edge for the combined mask, not two heights to add.
                android.graphics.Insets sides = insets.getInsets(handled);
                if (host.getPaddingLeft() != sides.left || host.getPaddingTop() != sides.top
                    || host.getPaddingRight() != sides.right || host.getPaddingBottom() != sides.bottom) {
                    host.setPadding(sides.left, sides.top, sides.right, sides.bottom);
                }
                nativeImeVisible = insets.isVisible(WindowInsets.Type.ime());
                publishIme();
                // Host owns these inset dimensions. WebView must not resize for them a second time.
                return new WindowInsets.Builder(insets).setInsets(handled, android.graphics.Insets.NONE).build();
            });
            host.requestApplyInsets();
        }
        // Android 8–10 retain framework adjustResize and the frontend's IME fallback.
        applySystemTheme(false);
    }

    private void publishIme() {
        if (Build.VERSION.SDK_INT < 30 || !entryReady || web == null
            || Boolean.valueOf(nativeImeVisible).equals(lastImeSent)) return;
        lastImeSent = nativeImeVisible;
        // The string interpolation is a native boolean only; no page contents cross this boundary.
        String visible = nativeImeVisible ? "true" : "false";
        web.evaluateJavascript("window.InkstoneAndroidImeVisible=" + visible
            + ";window.dispatchEvent(new CustomEvent('inkstone-ime',{detail:{visible:" + visible + "}}));", null);
    }

    private void openEditor() {
        entryReady = false;
        editorSelectionScope = false;
        if (host instanceof EditorSelectionHost) ((EditorSelectionHost) host).setEditorOverlay(false);
        lastImeSent = null;
        host.removeAllViews();
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            message("请先更新 Android System WebView，再打开砚记预览。", false);
            return;
        }
        final WebViewAssetLoader loader = new WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this)).build();
        web = new WebView(this);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccess(false);
        // Permission is for allowlisted native HTTPS operations only. Previously
        // this was WebView's default because the app had no INTERNET permission.
        settings.setBlockNetworkLoads(true);
        android.webkit.ServiceWorkerWebSettings worker = android.webkit.ServiceWorkerController.getInstance().getServiceWorkerWebSettings();
        worker.setAllowContentAccess(false);
        worker.setAllowFileAccess(false);
        worker.setBlockNetworkLoads(true);
        android.webkit.ServiceWorkerController.getInstance().setServiceWorkerClient(new android.webkit.ServiceWorkerClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebResourceRequest request) {
                return blockedResponse();
            }
        });
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setSupportMultipleWindows(false);
        settings.setMediaPlaybackRequiresUserGesture(true);
        WebView.setWebContentsDebuggingEnabled(false);
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onPermissionRequest(android.webkit.PermissionRequest req) {
                String[] requested=req.getResources();
                if(!entryReady||!foreground||cameraRequest!=null||!isOrigin(req.getOrigin())||
                        requested.length!=1||!android.webkit.PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(requested[0])){
                    req.deny();return;
                }
                if(checkSelfPermission(android.Manifest.permission.CAMERA)==android.content.pm.PackageManager.PERMISSION_GRANTED){
                    req.grant(requested);return;
                }
                cameraRequest=req;
                requestPermissions(new String[]{android.Manifest.permission.CAMERA},REQUEST_QR_CAMERA);
            }
            @Override public void onPermissionRequestCanceled(android.webkit.PermissionRequest req){
                if(cameraRequest==req)cameraRequest=null;
            }
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> result, FileChooserParams params) {
                if (view != web || picker != null || webPicker != null || hadPickerOnRecreate
                    || (params.getMode() != FileChooserParams.MODE_OPEN && params.getMode() != FileChooserParams.MODE_OPEN_MULTIPLE)) {
                    result.onReceiveValue(null);
                    return true;
                }
                webPicker = result;
                Intent choose = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
                java.util.List<String> types = new java.util.ArrayList<>();
                for (String accepted : params.getAcceptTypes()) {
                    for (String token : accepted.split(",")) {
                        String type = token.trim().toLowerCase(java.util.Locale.ROOT);
                        if (type.startsWith(".")) {
                            String extension=type.substring(1);
                            type=android.webkit.MimeTypeMap.getSingleton().getMimeTypeFromExtension(extension);
                            if (type==null) switch(extension){
                                case "md": case "markdown": types.add("text/plain"); type="text/markdown"; break;
                                case "csv": type="text/csv"; break;
                                case "tsv": type="text/tab-separated-values"; break;
                                case "docx": type="application/vnd.openxmlformats-officedocument.wordprocessingml.document"; break;
                                case "xlsx": type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"; break;
                                default: break;
                            }
                        }
                        if (type != null && type.matches("[a-z0-9!#$&+^_.-]+/([a-z0-9!#$&+^_.-]+|\\*)")) types.add(type);
                    }
                }
                if (!types.isEmpty()) choose.putExtra(Intent.EXTRA_MIME_TYPES, types.toArray(new String[0]));
                choose.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
                try { startActivityForResult(choose, PICK_WEB); }
                catch (RuntimeException e) { webPicker = null; result.onReceiveValue(null); }
                return true;
            }
        });
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                // The editor is a single bundled document. External and frame navigations are blocked.
                return true;
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                Uri uri = req.getUrl();
                if (isOrigin(uri) && uri.getPath() != null && uri.getPath().startsWith("/assets/")
                        && "GET".equals(req.getMethod())) {
                    WebResourceResponse response = loader.shouldInterceptRequest(uri);
                    if (response != null) return response;
                }
                return blockedResponse();
            }
            @Override public void onPageFinished(WebView view, String url) {
                if (view == web && ENTRY.equals(url)) {
                    entryReady = true;
                    publishIme();
                    // Fixed observer only on the exact bundled top-level page.
                    view.evaluateJavascript(OBSERVE_THEME, null);
                    notifyForeground();
                }
            }
            @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                if (view == web) web = null;
                host.removeView(view);
                view.destroy();
                hadPickerOnRecreate |= picker != null || webPicker != null;
                picker = null;
                webPicker = null;
                message("编辑器已关闭。点按重新打开；仅恢复已保存的内容。", true);
                return true;
            }
        });
        WebViewCompat.addWebMessageListener(web, BRIDGE, Collections.singleton(ORIGIN),
            (view, message, origin, mainFrame, reply) -> {
                if (view == web && mainFrame && isOrigin(origin)) handle(message.getData(), reply);
            });
        host.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        ColdSavedNotes.launchEditor(web,ENTRY,()->web!=null&&!isFinishing()&&!isDestroyed());
    }

    private void message(String body, boolean allowRetry) {
        applySystemTheme(false);
        host.removeAllViews();
        TextView status = new TextView(this);
        status.setText(body);
        status.setTextSize(18);
        status.setTextColor(Color.rgb(40, 29, 62));
        status.setGravity(android.view.Gravity.CENTER);
        status.setPadding(24, 24, 24, 24);
        host.addView(status, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        if (allowRetry) status.setOnClickListener(v -> openEditor());
    }

    private static WebResourceResponse blockedResponse() {
        return new WebResourceResponse("text/plain", "UTF-8", 403, "Blocked",
            Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
    }

    private static boolean isOrigin(Uri uri) {
        return "https".equals(uri.getScheme()) && "appassets.androidplatform.net".equals(uri.getHost())
            && (uri.getPort() == -1 || uri.getPort() == 443) && uri.getUserInfo() == null;
    }

    @Override public boolean dispatchTouchEvent(android.view.MotionEvent event) {
        float x = event.getRawX(), y = event.getRawY();
        switch (event.getActionMasked()) {
            case android.view.MotionEvent.ACTION_DOWN:
                editorTapUptime = -1;
                touchX = x;
                touchY = y;
                tapCandidate = web != null && event.getPointerCount() == 1;
                break;
            case android.view.MotionEvent.ACTION_MOVE:
                int slop = android.view.ViewConfiguration.get(this).getScaledTouchSlop();
                if (Math.abs(x - touchX) > slop || Math.abs(y - touchY) > slop) tapCandidate = false;
                break;
            case android.view.MotionEvent.ACTION_UP:
                int limit = android.view.ViewConfiguration.get(this).getScaledTouchSlop();
                if (tapCandidate && Math.abs(x - touchX) <= limit && Math.abs(y - touchY) <= limit
                    && event.getEventTime() - event.getDownTime() < 450) {
                    editorTapUptime = event.getEventTime();
                }
                tapCandidate = false;
                break;
            case android.view.MotionEvent.ACTION_POINTER_DOWN:
            case android.view.MotionEvent.ACTION_CANCEL:
                tapCandidate = false;
                editorTapUptime = -1;
                break;
            default: break;
        }
        return super.dispatchTouchEvent(event);
    }

    private void requestEditorIme() {
        long age = android.os.SystemClock.uptimeMillis() - editorTapUptime;
        if (!entryReady || web == null || editorTapUptime < 0 || age < 0 || age > 1000
            || !web.hasWindowFocus() || !web.hasFocus()) return;
        editorTapUptime = -1;
        android.view.inputmethod.InputMethodManager manager = getSystemService(android.view.inputmethod.InputMethodManager.class);
        if (manager != null) {
            manager.restartInput(web);
            manager.showSoftInput(web, android.view.inputmethod.InputMethodManager.SHOW_IMPLICIT);
        }
    }

    private void handle(String raw, JavaScriptReplyProxy reply) {
        if (raw == null || raw.length() > 6 * MAX_TEXT_BYTES + 2048) return;
        JSONObject req;
        try { req = new JSONObject(raw); }
        catch (JSONException ignored) { return; }
        String id = req.optString("id", "");
        if (id.isEmpty() || id.length() > 80) return;
        String op = req.optString("op", "");
        switch (op) {
            case "clipboardImage40":
                if (!hasWindowFocus() || !req.has("png")) { respond(reply,id,false,"请在前台复制图片"); break; }
                submit(id,reply,()->ClipboardImage40.copy(this,req.optString("png","")));break;
            case "pasteOwnImage40":
                try { respond(reply,id,true,ClipboardImage40.pasteOwn(this)); }
                catch(RuntimeException e){respond(reply,id,false,"无法读取图片剪贴板");}
                break;
            case "editorSelectionScope":
                if ("editor-selection-scope".equals(id) && req.opt("active") instanceof Boolean) {
                    editorSelectionScope = req.optBoolean("active");
                }
                break;
            case "editorSelectionOverlay":
                if ("editor-selection-overlay".equals(id) && req.opt("active") instanceof Boolean
                        && host instanceof EditorSelectionHost) {
                    ((EditorSelectionHost) host).setEditorOverlay(req.optBoolean("active"));
                }
                break;
            case "editorDismissSelection":
                if ("editor-dismiss-selection".equals(id) && host instanceof EditorSelectionHost) {
                    ((EditorSelectionHost) host).dismissEditorMode();
                }
                break;
            case "editorImeTap":
                if ("editor-ime-tap".equals(id)) requestEditorIme();
                break;
            case "markdownReadTree31":
            case "markdownWriteTree31": {
                boolean write="markdownWriteTree31".equals(op);
                byte[] zip=null;
                if(write){String b=req.optString("zip","");
                    if(b.isEmpty()||b.length()>4*1024*1024*4){respond(reply,id,false,"Markdown 目录交换限 12 MiB。");break;}
                    try{zip=android.util.Base64.decode(b,android.util.Base64.NO_WRAP);}catch(IllegalArgumentException ex){respond(reply,id,false,"目录内容无效。");break;}
                    if(zip.length==0||zip.length>MarkdownSaf31.LIMIT){respond(reply,id,false,"Markdown 目录交换限 12 MiB。");break;}
                }
                String tag="md31:"+(android.os.SystemClock.elapsedRealtime()+170000);
                launch(new Picker(PICK_STORAGE,id,reply,zip,tag),new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).putExtra(android.provider.DocumentsContract.EXTRA_INITIAL_URI,android.provider.DocumentsContract.buildDocumentUri(ArchiveSaf30.PROVIDER,"primary:Download"))
                   .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION|(write?Intent.FLAG_GRANT_WRITE_URI_PERMISSION:0)));
                break;
            }
            case "archiveChoose": {
                String local=req.optString("local","");
                if(!local.matches("[a-z0-9][a-z0-9_-]{0,79}")){respond(reply,id,false,"无效的笔记库。");return;}
                launch(new Picker(PICK_STORAGE,id,reply,null,(req.optBoolean("recovery30")?"recover30:":"portable:")+local),new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).addFlags((req.optBoolean("recovery30")?Intent.FLAG_GRANT_READ_URI_PERMISSION:MobileStorage.GRANTS) | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION));break;
            }
            case "archiveAction": {
                String local=req.optString("local",""), mode=req.optString("mode","");
                if(mode.startsWith("browseExport30:")){
                  String hash=mode.substring("browseExport30:".length());
                  if(!local.matches("[a-z0-9][a-z0-9_-]{0,79}")||!IncrementalArchive30.sha(hash)){respond(reply,id,false,"无效的恢复点。");break;}
                  Intent pick30=new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("application/zip")
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
                    .putExtra(Intent.EXTRA_TITLE,"Inkstone-Recovery-"+hash.substring(0,10)+".zip")
                    .putExtra(android.provider.DocumentsContract.EXTRA_INITIAL_URI,android.provider.DocumentsContract.buildDocumentUri(ArchiveSaf30.PROVIDER,"primary:Download"));
                  launch(new Picker(PICK_EXPORT,id,reply,null,"coldzip30:"+local+":"+hash),pick30);break;
                }
                submit(id,reply,()->MobileArchiveWorker.action(this,local,mode));break;
            }
            case "storageGet":
                submit(id, reply, storage::status);
                break;
            case "storageReset": {
                String kind = req.optString("kind", "");
                submit(id, reply, () -> { storage.reset(kind); return storage.status(); });
                break;
            }
            case "syncPickTree":
                launch(new Picker(PICK_SYNC_TREE,id,reply,null,"sync"),new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
                break;
            case "storageChoose": {
                String kind = req.optString("kind", "");
                if (!MobileStorage.known(kind)) { respond(reply, id, false, "无效的文件类别"); return; }
                launch(new Picker(PICK_STORAGE, id, reply, null, kind), new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)
                    .addFlags(MobileStorage.GRANTS | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION));
                break;
            }
            case "syncAutoSet":
                submitNetwork(syncIo, id, reply, () -> { if(UnifiedJobs.enabled())throw new java.io.IOException("请先停止本次后台同步。");return mobileSyncAuto.handle(op, manualSyncCredential.forAuto(req)); });
                break;
            case "syncAutoGet":
            case "syncAutoClear":
                submitNetwork(syncIo, id, reply, () -> mobileSyncAuto.handle(op, req));
                break;
            case "syncAutoPush":
                // An explicit user-approved queued save may finish after ordinary onPause.
                // No OS promise is made that Android will keep the process alive.
                submitNetwork(syncIo, id, reply, () -> mobileSyncAuto.handle(op, req));
                break;
            case "syncAutoPull": {
                if (!foreground) { respond(reply, id, false, "请在砚记打开时读取远端"); break; }
                final int opened = foregroundEpoch;
                submitNetwork(syncIo, id, reply, () -> {
                    if (!foreground || foregroundEpoch != opened) throw new MobileSyncV4.SafeError("应用已离开前台，自动拉取未开始。");
                    Object result = mobileSyncAuto.handle(op, req);
                    if (!foreground || foregroundEpoch != opened) throw new MobileSyncV4.SafeError("应用已离开前台，未应用远端结果。");
                    return result;
                });
                break;
            }
            case "syncCredentialState":
            case "syncCredentialSave":
            case "syncCredentialErase":
                submitNetwork(syncIo, id, reply, () -> manualSyncCredential.handle(op, req));
                break;
            case "syncLinkPreference":
                submitNetwork(id,reply,()->{
                    if(!foreground)throw new java.io.IOException("请在前台更改传输策略。");
                    String local=req.getString("local");JSONObject config=req.optJSONObject("policy");
                    return config==null?SyncLinkPolicy.get(this,local):SyncLinkPolicy.set(this,local,config);
                });break;
            case "syncUnified":
                // Classify only; all permission and configuration checks remain inside the job.
                JSONObject route35=req.optJSONObject("unified");
                boolean media35=route35!=null&&java.util.Arrays.asList("get","has","put","put-batch","backup","replicate","rotate").contains(route35.optString("Op"));
                submitNetwork(media35?mediaIo35:syncIo, id, reply, () -> {
                    UnifiedJobs.readyHost35(this);
                    JSONObject q=req.getJSONObject("unified");
                    if (!java.util.Arrays.asList("persistent-state","persistent-stop","persistent-pause","persistent-unpause").contains(q.optString("Op"))&&((JSONObject) mobileSyncAuto.handle("syncAutoGet",new JSONObject())).optBoolean("enabled"))
                        throw new java.io.IOException("请先关闭旧版自动同步。");
                    if(("forget-cloud-device".equals(q.optString("Op"))||"forget-hub-device".equals(q.optString("Op"))||"pair-claim".equals(q.optString("Op")))&&!foreground)throw new java.io.IOException("请在前台清除授权。");
                    if("authorize".equals(q.optString("Op"))){
                        if(!foreground)throw new java.io.IOException();
                        if("googledrive".equals(q.optString("Provider")))return driveAuthorization.request(this,q);
                    }
                    return UnifiedJobs.dispatch(this,q,syncTree);
                });
                break;
            case "syncRead":
                submitNetwork(syncIo, id, reply, () -> MobileSyncV4.run(manualSyncCredential.request(req)));
                break;
            case "shareCredentialState":
            case "shareCredentialSave":
            case "shareCredentialErase":
                submitNetwork(id, reply, () -> shareCredential.handle(op, req));
                break;
            case "manageMobileShare":
                submitNetwork(id, reply, () -> MobileShare.run(shareCredential.request(req)));
                break;
            case "manageMobileAiReference":
                submitNetwork(id, reply, () -> MobileAiReference.read(req));
                break;
            case "openPublicPage": {
                String destination = req.optString("destination", "");
                String target = "android-update".equals(destination) ? mobileNetwork.selectedUpdatePage() : MobileNetwork.publicPage(destination);
                if (target == null) {
                    respond(reply, id, false, "android-update".equals(destination) ? "请先重新检查 Android 正式版更新" : "不能打开此地址");
                    return;
                }
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(target)).addCategory(Intent.CATEGORY_BROWSABLE));
                    respond(reply, id, true, true);
                } catch (android.content.ActivityNotFoundException e) {
                    respond(reply, id, false, "找不到可打开网页的应用");
                }
                break;
            }
            case "getProxySettings":
                submit(id, reply, mobileNetwork::getProxySettings);
                break;
            case "setProxySettings":
                submitNetwork(id, reply, () -> mobileNetwork.setProxySettings(req));
                break;
            case "getInstalledUpdateInfo":
                submit(id, reply, mobileNetwork::installedUpdateInfo);
                break;
            case "checkUpdate":
                submitNetwork(id, reply, mobileNetwork::checkUpdate);
                break;
            case "listAiModels":
            case "getAiSettings":
            case "setAiSettings":
            case "clearAiKey":
            case "askAi":
                submitNetwork(id, reply, () -> mobileAi.handle(op, req));
                break;
            case "systemTheme":
                // Existing origin/frame gate is checked before this narrow operation.
                if (!entryReady || !id.equals("system-theme") || !(req.opt("dark") instanceof Boolean)) return;
                applySystemTheme(req.optBoolean("dark"));
                break;
            case "loadDraft":
                submit(id, reply, () -> {
                    try (InputStream stream = draft.openRead()) { return readText(stream); }
                    catch (FileNotFoundException e) { if (draft.getBaseFile().exists()) throw e; return null; }
                });
                break;
            case "saveDraft": {
                byte[] data = parseText(req, id, reply);
                if (data == null) return;
                if (data.length == 0 || (data[0] != '{' && data[0] != '[')) {
                    respond(reply, id, false, "草稿必须为 JSON 对象或数组");
                    return;
                }
                submit(id, reply, () -> {
                    FileOutputStream stream = draft.startWrite();
                    try {
                        stream.write(data);
                        // AtomicFile also syncs; explicitly check I/O errors before commit.
                        stream.getFD().sync();
                        draft.finishWrite(stream);
                    } catch (Exception e) {
                        draft.failWrite(stream);
                        throw e;
                    }
                    try (InputStream check = draft.openRead()) {
                        if (!java.util.Arrays.equals(data, readBytes(check))) throw new java.io.IOException("verification failed");
                    }
                    return true;
                });
                break;
            }
            case "importText":
                launch(new Picker(PICK_IMPORT, id, reply, null),
                    new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                        .setType("*/*").putExtra(Intent.EXTRA_MIME_TYPES,
                            new String[]{"text/plain","text/markdown","application/json","text/csv"}));
                break;
            case "exportText": {
                byte[] data = parseText(req, id, reply);
                if (data == null) return;
                String name = req.optString("name", "Inkstone-note.txt");
                if (!name.matches("[^\\p{Cntrl}/\\\\]{1,100}\\.(txt|md|json)")) name = "Inkstone-note.txt";
                String mime = name.endsWith(".json") ? "application/json" : name.endsWith(".md") ? "text/markdown" : "text/plain";
                launch(new Picker(PICK_EXPORT, id, reply, data),
                    new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                        .setType(mime).putExtra(Intent.EXTRA_TITLE, name));
                break;
            }
            case "exportBlob": {
                String encoded = req.optString("base64", "");
                if (encoded.isEmpty() || encoded.length() > (MAX_EXPORT_BYTES / 3) * 4) {
                    respond(reply, id, false, "不支持空文件或超过 12 MiB 的导出");
                    return;
                }
                String name = req.optString("name", "");
                if (!name.matches("[^\\p{Cntrl}/\\\\]{1,170}")) {
                    respond(reply, id, false, "导出文件名无效");
                    return;
                }
                String ext = name.substring(name.lastIndexOf('.') + 1).toLowerCase(java.util.Locale.ROOT);
                final String mime;
                switch (ext) {
                    case "txt": mime = "text/plain"; break;
                    case "md": mime = "text/markdown"; break;
                    case "html": mime = "text/html"; break;
                    case "json": mime = "application/json"; break;
                    case "zip": mime = "application/zip"; break;
                    case "pdf": mime = "application/pdf"; break;
                    case "docx": mime = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"; break;
                    case "png": mime = "image/png"; break;
                    case "jpg": case "jpeg": mime = "image/jpeg"; break;
                    case "webp": mime = "image/webp"; break;
                    default: mime = "application/octet-stream";
                }
                byte[] decoded;
                try { decoded = android.util.Base64.decode(encoded, android.util.Base64.NO_WRAP); }
                catch (IllegalArgumentException e) { respond(reply, id, false, "导出内容无法读取"); return; }
                if (decoded.length == 0 || decoded.length > MAX_EXPORT_BYTES) {
                    respond(reply, id, false, "不支持空文件或超过 12 MiB 的导出");
                    return;
                }
                String category = req.optString("category", "");
                if (MobileStorage.known(category) && storage.configured(category)) {
                    submit(id, reply, () -> storage.store(category, name, mime, decoded));
                    break;
                }
                launch(new Picker(PICK_EXPORT, id, reply, decoded),
                    new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                        .setType(mime).putExtra(Intent.EXTRA_TITLE, name));
                break;
            }
            default:
                respond(reply, id, false, "当前 Android 预览不支持此操作");
        }
    }

    private byte[] parseText(JSONObject req, String id, JavaScriptReplyProxy reply) {
        Object value = req.opt("text");
        if (!(value instanceof String)) {
            respond(reply, id, false, "缺少文本");
            return null;
        }
        byte[] data = ((String) value).getBytes(StandardCharsets.UTF_8);
        if (data.length > MAX_TEXT_BYTES) {
            respond(reply, id, false, "超过 4 MiB 上限");
            return null;
        }
        return data;
    }

    private void launch(Picker request, Intent intent) {
        if (picker != null || webPicker != null || hadPickerOnRecreate) {
            respond(request.reply, request.id, false, "请先完成或取消当前系统选取");
            return;
        }
        picker = request;
        try { startActivityForResult(intent, request.code); }
        catch (RuntimeException failure) {
            picker = null;
            respond(request.reply, request.id, false, "找不到系统文件选择器");
        }
    }

    @Override protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if(requestCode>=206){driveAuthorization.result(this,requestCode,resultCode,data);return;}
        if (requestCode == PICK_WEB) {
            ValueCallback<Uri[]> pending = webPicker;
            webPicker = null;
            hadPickerOnRecreate = false;
            if (pending == null) return;
            java.util.ArrayList<Uri> accepted = new java.util.ArrayList<>();
            if (resultCode == RESULT_OK && data != null) {
                android.content.ClipData clip = data.getClipData();
                if (clip != null && clip.getItemCount() <= 20) {
                    for (int i = 0; i < clip.getItemCount(); ++i) {
                        Uri uri = clip.getItemAt(i).getUri();
                        if (!canRead(uri)) { accepted.clear(); break; }
                        accepted.add(uri);
                    }
                } else if (clip == null && canRead(data.getData())) accepted.add(data.getData());
            }
            pending.onReceiveValue(accepted.isEmpty() ? null : accepted.toArray(new Uri[0]));
            return;
        }
        if(requestCode==PICK_SYNC_TREE){
            Picker current=picker;hadPickerOnRecreate=false;
            if(current==null||current.code!=PICK_SYNC_TREE)return;
            picker=null;
            syncTree=resultCode==RESULT_OK&&data!=null?data.getData():null;
            respond(current.reply,current.id,true,syncTree==null?"":syncTree.toString());
            return;
        }
        if (requestCode == PICK_STORAGE) {
            Picker result = picker;
            hadPickerOnRecreate = false;
            if (result == null || result.code != PICK_STORAGE) return;
            picker = null;
            if (resultCode != RESULT_OK || data == null) {
                respond(result.reply, result.id, true, null);
                return;
            }
            Uri picked = data.getData();
            int flags = data.getFlags();
            submit(result.id, result.reply, () -> {
                if(result.category.startsWith("md31:"))return MarkdownSaf31.run(this,picked,flags,result.bytes,Long.parseLong(result.category.substring(5)));
                if(result.category.startsWith("recover30:"))return RecoveryBrowser30.choose(this,result.category.substring(10),picked,flags);
                if(result.category.startsWith("portable:")){String local=result.category.substring(9);MobileArchiveWorker.choose(this,local,picked,syncTree,flags);return MobileArchiveWorker.action(this,local,"status");}
                storage.set(result.category, picked, flags);
                return storage.status();
            });
            return;
        }
        if (requestCode != PICK_IMPORT && requestCode != PICK_EXPORT) return;
        Picker result = picker;
        if (result == null) { hadPickerOnRecreate = false; return; }
        if (requestCode != result.code) return;
        picker = null;
        if (resultCode != RESULT_OK) { respond(result.reply, result.id, true, null); return; }
        Uri uri = data == null ? null : data.getData();
        if(result.code==PICK_EXPORT&&result.category.startsWith("coldzip30:")){
            if(uri==null||!canRead(uri)||!hasGrant(uri,Intent.FLAG_GRANT_WRITE_URI_PERMISSION)){respond(result.reply,result.id,false,"请选择允许读回校验的新文件。");return;}
            String[] bound30=result.category.split(":",-1);if(bound30.length!=3){respond(result.reply,result.id,false,"恢复请求不完整。");return;}
            submit(result.id,result.reply,()->ChosenRecovery30.export(this,bound30[1],bound30[2],uri));return;
        }
        int expectedGrant = result.code == PICK_IMPORT
            ? Intent.FLAG_GRANT_READ_URI_PERMISSION : Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
        if (uri == null || !"content".equals(uri.getScheme()) || !hasGrant(uri, expectedGrant)) {
            respond(result.reply, result.id, false, "系统没有返回可访问的文件");
            return;
        }
        submit(result.id, result.reply, () -> {
            if (result.code == PICK_IMPORT) {
                try (InputStream stream = getContentResolver().openInputStream(uri)) {
                    if (stream == null) throw new java.io.IOException("provider returned no stream");
                    return readText(stream);
                }
            }
            try (OutputStream stream = getContentResolver().openOutputStream(uri, "wt")) {
                if (stream == null) throw new java.io.IOException("provider returned no stream");
                stream.write(result.bytes);
                stream.flush();
            }
            return true;
        });
    }

    private boolean canRead(Uri uri) {
        return uri != null && "content".equals(uri.getScheme()) && hasGrant(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
    }

    private boolean hasGrant(Uri uri, int mode) {
        return checkUriPermission(uri, android.os.Process.myPid(), android.os.Process.myUid(), mode)
            == android.content.pm.PackageManager.PERMISSION_GRANTED;
    }

    private static byte[] readBytes(InputStream stream) throws java.io.IOException {
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        byte[] chunk = new byte[16_384];
        int n;
        while ((n = stream.read(chunk)) != -1) {
            if (n == 0) throw new java.io.IOException("zero progress");
            if (n > MAX_TEXT_BYTES - output.size()) throw new TooLarge();
            output.write(chunk, 0, n);
        }
        return output.toByteArray();
    }

    private static String readText(InputStream stream) throws java.io.IOException {
        String text = StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(readBytes(stream))).toString();
        return text.startsWith("\ufeff") ? text.substring(1) : text;
    }

    private static final class TooLarge extends java.io.IOException {}
    private interface Job { Object run() throws Exception; }
    private void submit(String id, JavaScriptReplyProxy reply, Job job) {
        try {
            io.execute(() -> {
                try { Object result = job.run(); runOnUiThread(() -> respond(reply, id, true, result)); }
                catch (ChosenRecovery30.Friendly e) { runOnUiThread(() -> respond(reply,id,false,e.getMessage())); }
                catch (TooLarge e) { runOnUiThread(() -> respond(reply, id, false, "超过 4 MiB 上限")); }
                catch (CharacterCodingException e) { runOnUiThread(() -> respond(reply, id, false, "仅支持 UTF-8 文本")); }
                catch (Exception e) { runOnUiThread(() -> respond(reply, id, false,
                    "文件操作未完成，请检查可用空间、授权与文件状态后重试")); }
            });
        } catch (RejectedExecutionException e) {
            respond(reply, id, false, "文件操作繁忙，请稍后重试");
        }
    }

    private boolean submitNetwork(String id, JavaScriptReplyProxy reply, Job job) {
        return submitNetwork(networkIo,id,reply,job);
    }

    private boolean submitNetwork(ThreadPoolExecutor worker, String id, JavaScriptReplyProxy reply, Job job) {
        try {
            worker.execute(() -> {
                try { Object result = job.run(); runOnUiThread(() -> respond(reply, id, true, result)); }
                catch (MobileNetwork.UserError | MobileSyncV4.SafeError | MobileShare.ShareError e) {
                    runOnUiThread(() -> respond(reply, id, false, e.getMessage()));
                }
                catch (Exception e) {
                    // Never reflect request URLs, network diagnostics, or credentials to the renderer.
                    runOnUiThread(() -> respond(reply, id, false, "请求未完成，请检查网络、代理或服务设置后重试"));
                }
            });
            return true;
        } catch (RejectedExecutionException e) {
            respond(reply, id, false, "网络请求繁忙，请稍后重试");
            return false;
        }
    }

    private void respond(JavaScriptReplyProxy reply, String id, boolean ok, Object result) {
        if (isDestroyed()) return;
        JSONObject packet = new JSONObject();
        try {
            packet.put("id", id).put("ok", ok).put(ok ? "value" : "error", result == null ? JSONObject.NULL : result);
            reply.postMessage(packet.toString());
        } catch (JSONException | IllegalStateException ignored) {
            // Renderer/frame may have closed; never leak path/provider exception details to the page.
        }
    }

    @Override protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        state.putBoolean("pickerInFlight", picker != null || webPicker != null || hadPickerOnRecreate);
    }

    @Override public void onRequestPermissionsResult(int code,String[] permissions,int[] results){
        super.onRequestPermissionsResult(code,permissions,results);
        if(code!=REQUEST_QR_CAMERA||cameraRequest==null)return;
        android.webkit.PermissionRequest req=cameraRequest;cameraRequest=null;
        if(results.length==1&&results[0]==android.content.pm.PackageManager.PERMISSION_GRANTED&&
                entryReady&&!isFinishing()&&isOrigin(req.getOrigin()))
            req.grant(new String[]{android.webkit.PermissionRequest.RESOURCE_VIDEO_CAPTURE});
        else req.deny();
    }
    @Override public void onBackPressed() {
        if (Build.VERSION.SDK_INT >= 30 && nativeImeVisible) {
            android.view.WindowInsetsController controller = getWindow().getInsetsController();
            if (controller != null) {
                if (web != null && entryReady) {
                    web.evaluateJavascript("window.dispatchEvent(new Event('inkstone-ime-will-hide'));", ignored -> {
                        if (!isDestroyed()) controller.hide(WindowInsets.Type.ime());
                    });
                    // Avoid a trapped Back if a renderer has stopped responding.
                    host.postDelayed(() -> {
                        if (!isDestroyed() && nativeImeVisible) controller.hide(WindowInsets.Type.ime());
                    }, 160);
                } else controller.hide(WindowInsets.Type.ime());
            }
            return; // Never close a note or modal while the system keyboard is still showing.
        }
        if (web == null) { super.onBackPressed(); return; }
        web.evaluateJavascript("Boolean((typeof Ink28!=='undefined' && Ink28.back()) || window.InkstoneMobileAgent?.back?.() || window.InkstoneMobile?.back?.())",
            handled -> { if (!"true".equals(handled) && !isFinishing()) super.onBackPressed(); });
    }

    @Override protected void onResume() {
        super.onResume();
        foreground = true; UnifiedJobs.visibility(this,true);
        ++foregroundEpoch;
        notifyForeground();
    }

    @Override protected void onPause() {
        foreground = false; UnifiedJobs.visibility(this,false);
        editorSelectionScope = false;
        if (entryReady && web != null) {
            web.evaluateJavascript("window.InkstoneAndroidForeground=false;window.dispatchEvent(new Event('inkstone-background'));", null);
        }
        super.onPause();
    }

    private void notifyForeground() {
        if (!entryReady || !foreground || web == null) return;
        web.evaluateJavascript("window.InkstoneAndroidForeground=true;window.dispatchEvent(new CustomEvent('inkstone-foreground',{detail:"
            + foregroundEpoch + "}));", null);
    }

    @Override protected void onDestroy() {
        driveAuthorization.clear();UnifiedJobs.destroyHost35(this);
        picker = null;
        if (webPicker != null) { webPicker.onReceiveValue(null); webPicker = null; }
        if (web != null) {
            host.removeView(web);
            web.destroy();
            web = null;
        }
        if (io != null) io.shutdown();
        if (networkIo != null) networkIo.shutdown();
        if (mediaIo35 != null) mediaIo35.shutdown();if (syncIo != null) syncIo.shutdown();
        super.onDestroy();
    }
}
