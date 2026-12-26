// SPDX-License-Identifier: GPL-3.0-only
package io.github.congee55.inkstone.android;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.InetAddress;
import java.net.Proxy;
import java.net.URI;
import java.net.UnknownHostException;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.TimeUnit;
import okhttp3.Dns;
import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.ResponseBody;
import org.json.JSONObject;

/** Explicit public-page references only. Never inherits sync/model cookies, credentials, or proxy. */
final class MobileAiReference {
    private static final int MAX_BYTES = 300 * 1024;
    private static final OkHttpClient CLIENT = new OkHttpClient.Builder()
        .proxy(Proxy.NO_PROXY).dns(MobileAiReference::resolvePublic)
        .followRedirects(false).followSslRedirects(false).retryOnConnectionFailure(false)
        .callTimeout(18, TimeUnit.SECONDS).connectTimeout(7, TimeUnit.SECONDS)
        .readTimeout(8, TimeUnit.SECONDS).build();

    private static MobileNetwork.UserError fail(String text) { return new MobileNetwork.UserError(text); }

    static URI publicUrl(String value) throws Exception {
        String input = value.trim();
        if (input.length() > 2048 || input.indexOf('\\') >= 0 || input.chars().anyMatch(Character::isISOControl))
            throw fail("请输入有效的公开 HTTPS 网页链接。");
        final URI uri;
        try { uri = URI.create(input); }
        catch (IllegalArgumentException bad) { throw fail("请输入有效的公开 HTTPS 网页链接。"); }
        String host = uri.getHost();
        if (!"https".equalsIgnoreCase(uri.getScheme()) || uri.getUserInfo() != null || uri.getFragment() != null
            || uri.getPort() != -1 && uri.getPort() != 443 || host == null || host.length() > 253
            || !host.matches("(?i)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])"))
            throw fail("仅支持公开 HTTPS 域名，不支持私有地址、登录链接或页内定位。");
        String lower = host.toLowerCase(Locale.ROOT);
        if (lower.matches(".*\\.(localhost|local|internal|lan|home|arpa|test|invalid|example|onion)$"))
            throw fail("不能读取本机或内网网页。");
        return uri;
    }

    static boolean publicAddress(InetAddress ip) {
        byte[] addr = ip.getAddress();
        int a=addr[0]&255,b=addr[1]&255,c=addr[2]&255;
        if (addr.length == 4)
            return a>0 && a<224 && a!=10 && a!=127
                && !(a==100 && b>=64 && b<=127) && !(a==169 && b==254)
                && !(a==172 && b>=16 && b<=31) && !(a==192 && (b==168 || b==0 || b==88 && c==99))
                && !(a==198 && (b==18 || b==19 || b==51 && c==100)) && !(a==203 && b==0 && c==113);
        // Reject non-global, transition and special-purpose IPv6 (including mapped addresses).
        return addr.length==16 && (a&0xe0)==0x20
            && !(a==0x20 && (b==0x02 || b==0x01 && (c<0x02 || c==0x0d && (addr[3]&255)==0xb8)))
            && !(a==0x3f && b>=0xf0);
    }

    private static List<InetAddress> resolvePublic(String hostname) throws UnknownHostException {
        List<InetAddress> found = Dns.SYSTEM.lookup(hostname);
        if (found.isEmpty() || !found.stream().allMatch(MobileAiReference::publicAddress))
            throw new UnknownHostException("Not a public address");
        // OkHttp uses this validated address list to connect while retaining hostname TLS verification.
        return found;
    }

    static JSONObject read(JSONObject request) throws Exception {
        if (!"readUrl".equals(request.optString("action"))) throw fail("此引用操作不可用。");
        URI url = publicUrl(request.optString("url", ""));
        Request req = new Request.Builder().url(url.toASCIIString())
            .header("Accept","text/html, text/plain, application/xhtml+xml")
            .header("User-Agent","Inkstone-Android-Reader/0.1").get().build();
        try (Response response=CLIENT.newCall(req).execute()) {
            int code=response.code();
            if (code>=300 && code<400) throw fail("网页要求跳转，请填写最终的公开 HTTPS 地址。");
            if (code!=200) throw fail("未能读取网页（HTTP "+code+"）。请检查链接或稍后重试。");
            ResponseBody body=response.body();
            MediaType type=body==null?null:body.contentType();
            if (body==null||type==null) throw fail("网页没有可读取的正文。");
            boolean html=(type.type().equals("text") && type.subtype().equals("html")) ||
                (type.type().equals("application") && type.subtype().equals("xhtml+xml"));
            if (!html && !(type.type().equals("text") && type.subtype().equals("plain")))
                throw fail("此链接不是支持的网页或纯文本。请下载文件后手动选取。");
            if (body.contentLength()>MAX_BYTES) throw fail("网页过大，请复制需要的正文。");
            byte[] bytes;
            try (InputStream in=body.byteStream(); ByteArrayOutputStream out=new ByteArrayOutputStream()) {
                byte[] chunk=new byte[8192]; int n;
                while ((n=in.read(chunk))!=-1) {
                    if (n>MAX_BYTES-out.size()) throw fail("网页过大，请复制需要的正文。");
                    out.write(chunk,0,n);
                }
                bytes=out.toByteArray();
            }
            String text=new String(bytes,type.charset(java.nio.charset.StandardCharsets.UTF_8));
            if (text.trim().isEmpty()) throw fail("网页没有可读取的正文。");
            // Raw markup is used only as input to the upstream offline safe text extractor.
            return new JSONObject().put("ok",true).put("name",url.getHost()).put("raw",text)
                .put("mediaType",html?"text/html":"text/plain");
        } catch (UnknownHostException unavailable) { throw fail("无法解析为公开网页地址。请核对域名。"); }
          catch (MobileNetwork.UserError validation) { throw validation; }
          catch (IOException unavailable) { throw fail("网页连接失败或超时，请稍后重试。"); }
    }
}
