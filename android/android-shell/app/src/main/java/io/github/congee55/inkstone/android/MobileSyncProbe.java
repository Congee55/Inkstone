// SPDX-License-Identifier: GPL-3.0-only
package io.github.congee55.inkstone.android;

import android.util.JsonReader;
import android.util.JsonToken;
import java.net.URI;
import java.net.URL;
import java.net.Proxy;
import java.nio.CharBuffer;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.io.*;
import java.util.Arrays;
import java.util.HashSet;
import javax.net.ssl.HttpsURLConnection;

/** Explicit one-shot probe of a user-entered WebDAV directory; not bidirectional sync. */
final class MobileSyncProbe {
    private static final int LIMIT = 8 * 1024 * 1024;
    private static final long TIMEOUT_NS = 15_000_000_000L;
    private static final String INVALID = "不是可识别的砚记 v2 同步清单。";
    private MobileSyncProbe() {}

    static URL manifestUrl(String directory) throws Exception {
        if (directory == null || directory.length() > 2048) throw new IllegalArgumentException();
        URI uri = new URI(new URI(directory.trim()).toASCIIString());
        String path = uri.getPath();
        if (!"https".equalsIgnoreCase(uri.getScheme()) || uri.getHost() == null ||
                uri.getPort() == 0 || uri.getPort() > 65535 ||
                uri.getUserInfo() != null || uri.getRawQuery() != null || uri.getRawFragment() != null ||
                path == null || !path.matches("/[^\\\\%\\p{Cntrl}]*\\.v2/?") ||
                !path.equals(uri.normalize().getPath()) || path.contains("//") || Arrays.asList(path.split("/", -1)).contains("..") || Arrays.asList(path.split("/", -1)).contains(".") ||
                !uri.getRawPath().equalsIgnoreCase(new URI(null,null,path,null).toASCIIString()))
            throw new IllegalArgumentException();
        return new URL(new URI("https", null, uri.getHost(), uri.getPort(),
            path + (path.endsWith("/") ? "" : "/") + "manifest.json", null, null).toASCIIString());
    }

    static String check(String directory, String expectedVaultId, String username, char[] password) {
        HttpsURLConnection conn = null;
        long start = System.nanoTime();
        try {
            URL target;
            try { target = manifestUrl(directory); }
            catch (Exception e) { return "请输入 Windows WebDAV 对应的 HTTPS 同步目录（文件名.v2/），不要包含用户信息、查询或片段。"; }
            String expected = expectedVaultId == null ? "" : expectedVaultId.trim();
            String user = username == null ? "" : username;
            if ((!expected.isEmpty() && !id(expected)) || user.length() > 256 ||
                    user.contains(":") || user.matches("(?s).*\\p{Cntrl}.*") ||
                    (password != null && password.length > 1024) ||
                    (user.isEmpty() && password != null && password.length != 0))
                return "库编号或 WebDAV 登录信息格式无效。";
            // No redirect, no cookies or cache-conditional requests from this implementation.
            conn = (HttpsURLConnection) target.openConnection(Proxy.NO_PROXY);
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(5000);
            conn.setReadTimeout(5000);
            conn.setUseCaches(false);
            conn.setRequestMethod("GET");
            conn.setRequestProperty("Accept", "application/json");
            conn.setRequestProperty("Accept-Encoding", "identity");
            if (!user.isEmpty()) {
                ByteBuffer bytes = StandardCharsets.UTF_8.encode(CharBuffer.wrap(password == null ? new char[0] : password));
                byte[] prefix = (user + ":").getBytes(StandardCharsets.UTF_8);
                byte[] combined = Arrays.copyOf(prefix, prefix.length + bytes.remaining());
                bytes.get(combined, prefix.length, combined.length-prefix.length);
                try { conn.setRequestProperty("Authorization", "Basic " +
                    android.util.Base64.encodeToString(combined, android.util.Base64.NO_WRAP)); }
                finally {
                    Arrays.fill(combined, (byte) 0);
                    if (bytes.hasArray()) Arrays.fill(bytes.array(), (byte) 0);
                }
            }
            int status = conn.getResponseCode();
            if (status == 401 || status == 403) return "WebDAV 未授权，请检查用户名、应用密码和访问权限。";
            if (status == 404) return "目标未找到清单；目录可能为空、路径不正确或服务隐藏了访问权限。";
            if (status >= 300 && status < 400) return "服务返回了跳转。未跟随跳转或转发凭据，请填写最终 HTTPS 目录。";
            if (status != 200) return "WebDAV 未返回可读取的清单（HTTP " + status + "）。";
            long length = conn.getContentLengthLong();
            if (length == 0 || length > LIMIT) return INVALID;
            try (InputStream in = conn.getInputStream()) {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] block = new byte[8192];
                int n;
                while ((n = in.read(block)) != -1) {
                    if (n == 0 || n > LIMIT - out.size() || System.nanoTime()-start > TIMEOUT_NS)
                        return "读取超出清单大小或时间上限。";
                    out.write(block, 0, n);
                }
                if (length >= 0 && out.size() != length) return "清单响应不完整。";
                return inspect(out.toByteArray(), expected);
            }
        } catch (Exception ignored) {
            return "无法安全读取 WebDAV 清单，请检查地址、TLS、权限和网络后重试。";
        } finally {
            if (conn != null) conn.disconnect();
            if (password != null) Arrays.fill(password, '\0');
        }
    }

    private static boolean id(String s) {
        return s != null && s.matches("[a-z0-9][a-z0-9_-]{0,79}") &&
            !s.matches("con|prn|aux|nul|com[0-9]|lpt[0-9]");
    }

    static String inspect(byte[] bytes, String expected) {
        if (bytes.length == 0 || bytes.length > LIMIT) return INVALID;
        try (JsonReader reader = new JsonReader(new InputStreamReader(new ByteArrayInputStream(bytes),
                StandardCharsets.UTF_8.newDecoder()))) {
            reader.setLenient(false);
            String kind = null, vault = null;
            int version = 0;
            long generation = 0;
            HashSet<String> keys = new HashSet<>();
            reader.beginObject();
            while (reader.hasNext()) {
                String key = reader.nextName();
                if (!keys.add(key)) return INVALID;
                switch (key) {
                    case "kind": if (reader.peek()!=JsonToken.STRING) return INVALID; kind=reader.nextString(); break;
                    case "vaultId": if (reader.peek()!=JsonToken.STRING) return INVALID; vault=reader.nextString(); break;
                    case "version": if (reader.peek()!=JsonToken.NUMBER) return INVALID; version=reader.nextInt(); break;
                    case "generation": if (reader.peek()!=JsonToken.NUMBER) return INVALID; generation=reader.nextLong(); break;
                    case "folders": if (reader.peek()!=JsonToken.BEGIN_ARRAY && reader.peek()!=JsonToken.NULL) return INVALID; skip(reader,0); break;
                    case "notes": if (reader.peek()!=JsonToken.BEGIN_OBJECT) return INVALID; skip(reader,0); break;
                    default: return INVALID;
                }
            }
            reader.endObject();
            if (reader.peek()!=JsonToken.END_DOCUMENT || keys.size()!=6 || !"inkstone-delta".equals(kind) ||
                    version!=2 || !id(vault) || generation<1 || generation>(1L<<53)) return INVALID;
            if (expected != null && !expected.isEmpty() && !expected.equals(vault))
                return "清单协议匹配，但库编号与填写的预期值不同。未执行同步。";
            return "已读到砚记 v2 清单头；未验证笔记、附件或写入能力，也未执行同步。";
        } catch (Exception ignored) { return INVALID; }
    }

    private static void skip(JsonReader r,int depth) throws IOException {
        if (depth>12) throw new IOException("depth");
        switch(r.peek()) {
            case BEGIN_ARRAY:
                r.beginArray(); while(r.hasNext()) skip(r,depth+1); r.endArray(); break;
            case BEGIN_OBJECT:
                r.beginObject(); while(r.hasNext()){ r.nextName(); skip(r,depth+1); } r.endObject(); break;
            default: r.skipValue();
        }
    }
}
