// SPDX-License-Identifier: GPL-3.0-only
package io.github.congee55.inkstone.android;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.InetSocketAddress;
import java.net.Proxy;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.net.ssl.HttpsURLConnection;

/** Explicit app-only proxy and read-only public mobile release metadata; no WebView networking. */
final class MobileNetwork {
    private static final String REPO = "https://github.com/Congee55/Inkstone";
    private static final String RELEASES = REPO + "/releases";
    private static final String GITHUB_API = "https://api.github.com/repos/Congee55/Inkstone/releases?per_page=30";
    private static final Pattern TAG = Pattern.compile("^android-v(0|[1-9]\\d{0,5})\\.(0|[1-9]\\d{0,5})\\.(0|[1-9]\\d{0,5})(?:-(test|preview|beta|rc)(?:[.-]?(0|[1-9]\\d{0,5}))?)?$");
    private static final String STABLE_PACKAGE = "io.github.congee55.inkstone.android";
    private static final String RELEASE_ASSET = "https://github.com/Congee55/Inkstone/releases/download/";
    private static final Pattern DIGEST = Pattern.compile("sha256:[0-9a-f]{64}");
    private static final long MAX_APK_BYTES = 256L * 1024 * 1024;
    private static final long OFFER_LIFETIME = TimeUnit.MINUTES.toNanos(15);
    private static final int RESPONSE_CAP = 2 * 1024 * 1024;
    private final Context context;
    private static final class UpdateOffer {
        final String page;
        final long request, checkedAt;
        UpdateOffer(String page, long request, long checkedAt) {
            this.page = page;
            this.request = request;
            this.checkedAt = checkedAt;
        }
    }
    private long requestSerial;
    private UpdateOffer offer;

    static final class UserError extends IOException {
        private static final long serialVersionUID = 1L;
        UserError(String safeMessage) { super(safeMessage); }
    }

    MobileNetwork(Context context) { this.context = context.getApplicationContext(); }

    private static SharedPreferences preferences(Context ctx) {
        return ctx.getSharedPreferences("inkstone_mobile_network", Context.MODE_PRIVATE);
    }

    static Proxy proxy(Context ctx) {
        SharedPreferences prefs = preferences(ctx);
        if (!"http".equals(prefs.getString("mode", "direct"))) return Proxy.NO_PROXY;
        String host = prefs.getString("host", "");
        int port = prefs.getInt("port", 0);
        // Invalid saved settings never cause a transparent direct retry.
        if (!validHost(host) || port < 1 || port > 65535) throw new IllegalStateException("Invalid stored proxy");
        return new Proxy(Proxy.Type.HTTP, InetSocketAddress.createUnresolved(host, port));
    }

    static String publicPage(String choice) {
        return switch (choice) {
            case "repo" -> REPO;
            case "issues" -> REPO + "/issues";
            case "releases" -> RELEASES;
            default -> null;
        };
    }

    JSONObject getProxySettings() throws Exception {
        SharedPreferences prefs = preferences(context);
        boolean useProxy = "http".equals(prefs.getString("mode", "direct"));
        return new JSONObject().put("mode", useProxy ? "http" : "direct")
            .put("host", useProxy ? prefs.getString("host", "") : "")
            .put("port", useProxy ? prefs.getInt("port", 0) : JSONObject.NULL);
    }

    JSONObject setProxySettings(JSONObject request) throws Exception {
        String mode = request.optString("mode", "");
        if ("direct".equals(mode)) {
            if (!preferences(context).edit().clear().commit()) throw new UserError("代理设置未保存");
        } else if ("http".equals(mode)) {
            String host = request.optString("host", "").trim();
            if (host.startsWith("[") && host.endsWith("]")) host = host.substring(1, host.length() - 1);
            Object rawPort = request.opt("port");
            if (!(rawPort instanceof Number)) throw new UserError("请输入 1–65535 的整数端口");
            double numeric = ((Number) rawPort).doubleValue();
            if (numeric != Math.floor(numeric) || numeric < 1 || numeric > 65535)
                throw new UserError("请输入 1–65535 的整数端口");
            if (!validHost(host)) throw new UserError("请输入代理主机名或 IP 地址，不含协议、端口和凭据");
            if (!preferences(context).edit().clear().putString("mode", "http").putString("host", host)
                .putInt("port", (int) numeric).commit()) throw new UserError("代理设置未保存");
        } else throw new UserError("移动版目前仅支持直连或 HTTP 代理");
        return getProxySettings();
    }

    static boolean validHost(String host) {
        if (host == null || host.isEmpty() || host.length() > 253) return false;
        if (host.indexOf(':') >= 0) return host.matches("[0-9A-Fa-f:.]{2,64}") && validIpv6(host);
        for (String label : host.split("\\.", -1)) {
            if (!label.matches("[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?")) return false;
        }
        return true;
    }

    private static boolean validIpv6(String value) {
        try { return java.net.InetAddress.getByName(value) instanceof java.net.Inet6Address; }
        catch (java.net.UnknownHostException e) { return false; }
    }

    boolean isStableChannel(String version) {
        int[] order = parseVersion("android-v" + version);
        return STABLE_PACKAGE.equals(context.getPackageName()) && order != null && order[3] == 4;
    }

    JSONObject installedUpdateInfo() throws Exception {
        String current = context.getPackageManager().getPackageInfo(context.getPackageName(), 0).versionName;
        if (parseVersion("android-v" + current) == null) throw new UserError("无法识别当前 Android 版本号");
        return new JSONObject().put("currentVersion", current).put("stableChannel", isStableChannel(current))
            .put("separatePreview", !STABLE_PACKAGE.equals(context.getPackageName()));
    }

    synchronized String selectedUpdatePage() {
        UpdateOffer result = offer;
        if (result == null || result.request != requestSerial
              || System.nanoTime() - result.checkedAt >= OFFER_LIFETIME) return null;
        return result.page;
    }

    private synchronized long startCheck() {
        offer = null;
        return ++requestSerial;
    }

    private synchronized void finishCheck(JSONObject result, long request) throws Exception {
        if (request != requestSerial) return;
        if (result.getBoolean("newer") || result.getBoolean("separatePreview") && !result.isNull("assetName")) {
            // Cache only a deterministic tag URL; nothing in the open command can supply a URL.
            offer = new UpdateOffer(result.getString("releaseUrl"), request, System.nanoTime());
        }
    }

    JSONObject checkUpdate() throws Exception {
        long request = startCheck();
        JSONObject installed = installedUpdateInfo();
        String current = installed.getString("currentVersion");
        HttpsURLConnection connection = (HttpsURLConnection) new URL(GITHUB_API).openConnection(proxy(context));
        connection.setRequestMethod("GET");
        connection.setInstanceFollowRedirects(false);
        connection.setUseCaches(false);
        connection.setConnectTimeout(9000);
        connection.setReadTimeout(9000);
        connection.setRequestProperty("Accept", "application/vnd.github+json");
        connection.setRequestProperty("X-GitHub-Api-Version", "2022-11-28");
        connection.setRequestProperty("User-Agent", "Inkstone-Android-Update");
        try {
            int response = connection.getResponseCode();
            if (response == 403 || response == 429) throw new UserError("GitHub 暂时限制检查，请稍后重试");
            if (response != 200) throw new UserError("GitHub 发布信息暂不可用");
            byte[] bytes;
            try (InputStream in = connection.getInputStream()) { bytes = readBounded(in, RESPONSE_CAP); }
            JSONObject result = selectRelease(new JSONArray(new String(bytes, StandardCharsets.UTF_8)), current);
            result.put("stableChannel", installed.getBoolean("stableChannel"))
                .put("separatePreview", installed.getBoolean("separatePreview"));
            finishCheck(result, request);
            return result;
        } finally {
            connection.disconnect();
        }
    }

    static byte[] readBounded(InputStream in, int cap) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] block = new byte[8192];
        int n;
        while ((n = in.read(block)) != -1) {
            if (n == 0 || n > cap - out.size()) throw new UserError("服务返回的数据超出安全上限或读取不完整");
            out.write(block, 0, n);
        }
        return out.toByteArray();
    }

    static JSONObject selectRelease(JSONArray releases, String currentVersion) throws Exception {
        String bestTag = null;
        int[] bestVersion = null;
        int[] currentOrder = parseVersion("android-v" + currentVersion);
        if (currentOrder == null) throw new UserError("无法识别当前 Android 版本号");
        for (int i = 0; i < Math.min(30, releases.length()); i++) {
            JSONObject release = releases.optJSONObject(i);
            if (release == null || !Boolean.FALSE.equals(release.opt("draft"))
              || !Boolean.FALSE.equals(release.opt("prerelease"))) continue;
            String tag = release.optString("tag_name", "");
            int[] version = parseVersion(tag);
            if (version == null || version[3] != 4 || !(RELEASES + "/tag/" + tag).equals(release.opt("html_url"))
              || !hasAndroidApk(release.optJSONArray("assets"), tag)) continue;
            if (bestVersion == null || compare(version, bestVersion) > 0) {
                bestTag = tag;
                bestVersion = version;
            }
        }
        return new JSONObject()
            .put("currentVersion", currentVersion)
            .put("latestVersion", bestTag == null ? JSONObject.NULL : bestTag.substring("android-v".length()))
            .put("newer", bestVersion != null && compare(bestVersion, currentOrder) > 0)
            .put("releaseUrl", bestTag == null ? RELEASES : RELEASES + "/tag/" + bestTag)
            .put("assetName", bestTag == null ? JSONObject.NULL : assetName(bestTag));
    }

    private static String assetName(String tag) {
        return "Inkstone-Android-" + tag.substring("android-v".length()) + ".apk";
    }

    private static boolean hasAndroidApk(JSONArray assets, String tag) {
        if (assets == null || assets.length() > 100) return false;
        final String expectedName = assetName(tag);
        final String expectedUrl = RELEASE_ASSET + tag + "/" + expectedName;
        int matches = 0;
        for (int i = 0; i < assets.length(); i++) {
            JSONObject asset = assets.optJSONObject(i);
            if (asset == null || !expectedName.equals(asset.opt("name"))) continue;
            if (++matches != 1 || !"uploaded".equals(asset.opt("state"))
              || !expectedUrl.equals(asset.opt("browser_download_url"))) return false;
            Object size = asset.opt("size");
            if (!(size instanceof Number n) || n.doubleValue() != n.longValue()
              || n.longValue() < 1 || n.longValue() > MAX_APK_BYTES) return false;
            Object digest = asset.opt("digest");
            if (digest != null && digest != JSONObject.NULL
              && (!(digest instanceof String value) || !DIGEST.matcher(value).matches())) return false;
        }
        return matches == 1;
    }

    private static int[] parseVersion(String tag) {
        Matcher m = TAG.matcher(tag);
        if (!m.matches()) return null;
        int rank = switch (m.group(4) == null ? "" : m.group(4)) {
            case "test" -> 0;
            case "preview" -> 1;
            case "beta" -> 2;
            case "rc" -> 3;
            default -> 4;
        };
        return new int[]{Integer.parseInt(m.group(1)), Integer.parseInt(m.group(2)), Integer.parseInt(m.group(3)), rank,
            m.group(5) == null ? 0 : Integer.parseInt(m.group(5))};
    }

    private static int compare(int[] a, int[] b) {
        for (int i = 0; i < a.length; i++) if (a[i] != b[i]) return Integer.compare(a[i], b[i]);
        return 0;
    }
}
