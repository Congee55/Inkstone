// SPDX-License-Identifier: GPL-3.0-only
package io.github.congee55.inkstone.android;

import java.math.BigDecimal;
import java.math.MathContext;
import java.math.RoundingMode;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.regex.Pattern;
import org.json.*;

/** Mobile editor document -> the Windows 0.2.23 v2 sync wire body and immutable originals. */
final class MobileSyncProjection {
    static final int ASSET_MAX = 6 << 20;
    private static final int TOTAL_ASSET_MAX = 8 << 20;
    private static final int BODY_MAX = 512 << 10;
    private static final int MAX_NODES = 100_000;
    private static final Set<String> ATTRS = new HashSet<>(Arrays.asList(
        ("id targetId label blockId type checked level start textAlign language title collapsed wrap rowspan colspan colwidth " +
         "background color backgroundColor fontFamily fontSize href target rel class src alt width height crop imageAlign assetId mime size " +
         "data name open linkId noteId alias").split(" ")));
    private static final Pattern MIME = Pattern.compile("[a-zA-Z0-9_.+-]+/[a-zA-Z0-9_.+-]+");
    private static final Pattern IMAGE = Pattern.compile("image/(png|jpeg|gif|webp)");
    private static final Pattern IMAGE_DATA = Pattern.compile("data:(image/(?:png|jpeg|gif|webp));base64", Pattern.CASE_INSENSITIVE);
    private static final String[] BODY_FIELDS = {"id", "title", "folder", "tags", "doc", "star", "schemaVersion"};

    static final class Note {
        final String id, folder, hash;
        final byte[] body;
        final Map<String, byte[]> assets;
        final long created, updated, revision;
        Note(String id, String folder, byte[] body, Map<String, byte[]> assets, long created, long updated, long revision) throws Exception {
            this.id = id;
            this.folder = folder;
            this.body = body;
            this.hash = MobileSyncV4.sha(body);
            this.assets = Collections.unmodifiableMap(assets);
            this.created = created;
            this.updated = updated;
            this.revision = revision;
        }
    }
    private static final class Walk {
        final TreeMap<String, byte[]> assets = new TreeMap<>();
        int assetBytes, nodes, characters;
    }

    private MobileSyncProjection() {}
    private static MobileSyncV4.SafeError invalid() {
        return new MobileSyncV4.SafeError("本机笔记格式或附件原件未通过校验，未上传。");
    }
    private static void require(boolean ok) throws MobileSyncV4.SafeError { if (!ok) throw invalid(); }
    private static boolean missing(Object v) { return v == null || v == JSONObject.NULL; }
    private static boolean blank(Object v) { return missing(v) || "".equals(v); }

    static Note project(JSONObject in) throws Exception {
        try {
            require(in != null && !in.optBoolean("trash", false));
            String id = string(in.get("id"), 80), title = string(in.get("title"), 140), folder = string(in.get("folder"), 100);
            require(MobileSyncV4.id(id) && folder.indexOf('\0') < 0 && folder.indexOf('\n') < 0 && folder.indexOf('\r') < 0);
            Object star = in.get("star");
            require(star instanceof Boolean);
            long created = integer(in.get("created")), updated = integer(in.get("updated")), revision = integer(in.get("revision"));
            require(revision > 0);
            long schema = in.has("schemaVersion") ? integer(in.get("schemaVersion")) : 2;
            if (schema == 0) schema = 2;
            require(schema == 1 || schema == 2);
            Object tags = in.get("tags");
            if (missing(tags)) tags = new JSONArray();
            require(tags instanceof JSONArray && ((JSONArray) tags).length() <= 20);
            for (int i = 0; i < ((JSONArray) tags).length(); i++) string(((JSONArray) tags).get(i), 30);

            JSONObject rawDoc = in.getJSONObject("doc");
            require("doc".equals(rawDoc.opt("type")));
            Walk walk = new Walk();
            JSONObject out = new JSONObject().put("id", id).put("title", title).put("folder", folder).put("tags", tags)
                .put("doc", node(rawDoc, walk, 0)).put("star", star).put("schemaVersion", schema);
            StringBuilder canonical = new StringBuilder();
            GoJson.fields(canonical, out, Arrays.asList(BODY_FIELDS));
            byte[] body = canonical.toString().getBytes(StandardCharsets.UTF_8);
            if (body.length > BODY_MAX) throw new MobileSyncV4.SafeError("单篇同步正文超过 512 KiB，未上传。");
            return new Note(id, folder, body, walk.assets, created, updated, revision);
        } catch (JSONException | IllegalArgumentException e) {
            throw invalid();
        }
    }

    private static String string(Object v, int limit) throws MobileSyncV4.SafeError {
        require(v instanceof String);
        String s = (String) v;
        require(s.length() <= limit);
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (Character.isHighSurrogate(c)) require(++i < s.length() && Character.isLowSurrogate(s.charAt(i)));
            else require(!Character.isLowSurrogate(c));
        }
        return s;
    }
    private static long integer(Object v) throws MobileSyncV4.SafeError {
        require(v instanceof Number);
        double d = ((Number) v).doubleValue();
        require(Double.isFinite(d) && d >= 0 && d <= MobileSyncV4.JS_MAX && d == (long) d);
        return (long) d;
    }
    private static String docString(Object v, Walk walk) throws MobileSyncV4.SafeError {
        String s = string(v, BODY_MAX);
        require(s.length() <= BODY_MAX - walk.characters);
        walk.characters += s.length();
        return s;
    }

    private static JSONObject node(JSONObject in, Walk walk, int depth) throws Exception {
        require(depth <= 100 && ++walk.nodes <= MAX_NODES);
        String kind = docString(in.get("type"), walk);
        require(!kind.isEmpty());
        JSONObject out = new JSONObject();
        boolean isAsset = "image".equals(kind) || "attachment".equals(kind);
        Iterator<String> keys = in.keys();
        while (keys.hasNext()) {
            String k = keys.next();
            Object v = in.get(k);
            switch (k) {
                case "type": out.put(k, kind); break;
                case "text": out.put(k, docString(v, walk)); break;
                case "content":
                case "marks":
                    require(v instanceof JSONArray);
                    JSONArray src = (JSONArray) v, list = new JSONArray();
                    for (int i = 0; i < src.length(); i++) list.put(node(src.getJSONObject(i), walk, depth + 1));
                    out.put(k, list);
                    break;
                case "attrs":
                    require(v instanceof JSONObject);
                    out.put(k, attrs((JSONObject) v, kind, isAsset, walk));
                    break;
                default: throw invalid();
            }
        }
        if("inlineMath".equals(kind)||"blockMath".equals(kind))require(out.has("attrs")&&out.getJSONObject("attrs").has("latex")&&!out.has("content"));
        require(!isAsset || out.has("attrs"));
        return out;
    }

    private static JSONObject attrs(JSONObject in, String kind, boolean isAsset, Walk walk) throws Exception {
        JSONObject out = new JSONObject();
        Iterator<String> keys = in.keys();
        while (keys.hasNext()) {
            String k = keys.next();
            Object v = in.get(k);
            if ("proseAlign".equals(k)||"cellVAlign".equals(k)) {
                boolean prose="proseAlign".equals(k);
                require(prose?("paragraph".equals(kind)||"heading".equals(kind)):("tableCell".equals(kind)||"tableHeader".equals(kind)));
                if (!missing(v)) {
                    require(prose?("left".equals(v)||"center".equals(v)||"right".equals(v)||"justify".equals(v)):("top".equals(v)||"middle".equals(v)||"bottom".equals(v)));
                    out.put(k,v);
                }
                continue;
            }
            if ("rowHeight".equals(k)||"tableScale".equals(k)) {
                boolean row="rowHeight".equals(k);require(row?"tableRow".equals(kind):"table".equals(kind));
                if (!missing(v)) {long n=integer(v);require(n>=(row?24:50)&&n<=(row?512:200));if(row||n!=100)out.put(k,n);} continue;
            }
            if ("latex".equals(k)) {
                require(("inlineMath".equals(kind)||"blockMath".equals(kind))&&in.length()==1&&v instanceof String&&((String)v).length()<=32768);
                out.put(k,v);continue;
            }
            if ("maxRows".equals(k)) {
                long rows = integer(v);
                require("codeBlock".equals(kind) && rows <= 35);
                if (rows != 0) out.put(k, rows);
                continue;
            }
            if ("align".equals(k)) {
                require(("tableCell".equals(kind) || "tableHeader".equals(kind)) &&
                    (missing(v) || "left".equals(v) || "center".equals(v) || "right".equals(v)));
            } else if (!ATTRS.contains(k)) {
                throw new MobileSyncV4.SafeError("笔记包含电脑版无法识别的属性，未上传。");
            }
            if ("src".equals(k) || "data".equals(k)) {
                if (isAsset && !blank(v)) continue; // Decoded and checked below, never sent inline.
                require(blank(v));
            }
            if (v instanceof String) docString(v, walk);
            else if (v instanceof JSONArray && "colwidth".equals(k)) {
                JSONArray widths = (JSONArray) v;
                require(widths.length() <= 4096);
                JSONArray normalized = new JSONArray();
                for (int i = 0; i < widths.length(); i++) {
                    Object width = widths.get(i);
                    require(missing(width) || width instanceof Number && Double.isFinite(((Number) width).doubleValue()));
                    normalized.put(missing(width) ? JSONObject.NULL : ((Number) width).doubleValue());
                }
                v = normalized;
            } else {
                require(missing(v) || v instanceof Boolean || v instanceof Number && Double.isFinite(((Number) v).doubleValue()));
                if (v instanceof Number) v = ((Number) v).doubleValue();
            }
            out.put(k, v);
        }
        if (isAsset) materialize(in, out, "image".equals(kind), walk);
        return out;
    }

    private static void materialize(JSONObject in, JSONObject out, boolean image, Walk walk) throws Exception {
        String mime, encoded;
        if (image) {
            require(blank(in.opt("data")));
            String inline = string(in.get("src"), encodedLimit() + 90);
            int comma = inline.indexOf(',');
            require(comma > 0 && comma < 80);
            java.util.regex.Matcher header = IMAGE_DATA.matcher(inline.substring(0, comma));
            require(header.matches());
            mime = header.group(1).toLowerCase(Locale.ROOT);
            encoded = inline.substring(comma + 1);
            Object declaredMime = in.opt("mime");
            require(blank(declaredMime) || mime.equalsIgnoreCase(string(declaredMime, 159)));
        } else {
            require(blank(in.opt("src")));
            mime = string(in.get("mime"), 159);
            encoded = string(in.get("data"), encodedLimit());
        }
        require(MIME.matcher(mime).matches() && (!image || IMAGE.matcher(mime).matches()));
        byte[] binary = decode(encoded);
        require(!image || binary.length > 0);
        Object declaredSize = in.opt("size");
        require((image && missing(declaredSize)) || integer(declaredSize) == binary.length);
        String id = MobileSyncV4.sha(binary) + "." + extension(mime);
        Object declaredRef = in.opt("assetId");
        require(blank(declaredRef) || id.equals(declaredRef));
        if (!walk.assets.containsKey(id)) {
            require(binary.length <= TOTAL_ASSET_MAX - walk.assetBytes && walk.assets.size() < 2048);
            walk.assets.put(id, binary);
            walk.assetBytes += binary.length;
        }
        out.put("assetId", id).put("mime", mime).put("size", binary.length);
    }
    private static int encodedLimit() { return (ASSET_MAX + 2) / 3 * 4; }
    private static byte[] decode(String encoded) throws MobileSyncV4.SafeError {
        require(encoded.length() <= encodedLimit());
        // Match Go StdEncoding: accept CR/LF wrapping only and require padded quartets.
        encoded = encoded.replace("\r", "").replace("\n", "");
        require(encoded.length() % 4 == 0);
        try {
            byte[] b = Base64.getDecoder().decode(encoded);
            require(b.length <= ASSET_MAX);
            return b;
        } catch (IllegalArgumentException bad) { throw invalid(); }
    }
    private static String extension(String mime) {
        switch (mime.toLowerCase(Locale.ROOT)) {
            case "image/jpeg": return "jpg";
            case "image/png": return "png";
            case "image/gif": return "gif";
            case "image/webp": return "webp";
            case "image/bmp": return "bmp";
            case "image/avif": return "avif";
            case "application/pdf": return "pdf";
            case "application/vnd.openxmlformats-officedocument.wordprocessingml.document": return "docx";
            case "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": return "xlsx";
            case "application/vnd.openxmlformats-officedocument.presentationml.presentation": return "pptx";
            case "application/msword": return "doc";
            case "text/plain": return "txt";
            case "text/markdown": return "md";
            case "text/csv": return "csv";
            case "audio/mpeg": return "mp3";
            case "audio/wav": return "wav";
            case "video/mp4": return "mp4";
            default: return "bin";
        }
    }

    /** Go encoding/json representation for the restricted JSON shape above. */
    static final class GoJson {
        private static final String HEX = "0123456789abcdef";
        private GoJson() {}
        static String quote(String s) { return appendQuoted(new StringBuilder(), s).toString(); }
        static String encode(Object value) throws Exception {
            StringBuilder b = new StringBuilder();
            append(b, value);
            return b.toString();
        }
        static void fields(StringBuilder b, JSONObject object, List<String> ordered) throws Exception {
            b.append('{');
            boolean first = true;
            for (String name : ordered) {
                if (!first) b.append(',');
                first = false;
                appendQuoted(b, name).append(':');
                append(b, object.get(name));
            }
            b.append('}');
        }
        private static void append(StringBuilder b, Object v) throws Exception {
            if (missing(v)) b.append("null");
            else if (v instanceof String) appendQuoted(b, (String) v);
            else if (v instanceof Boolean) b.append(v);
            else if (v instanceof Integer || v instanceof Long || v instanceof Short || v instanceof Byte) b.append(v);
            else if (v instanceof Number) b.append(float64(((Number) v).doubleValue()));
            else if (v instanceof JSONArray) {
                JSONArray a = (JSONArray) v;
                b.append('[');
                for (int i = 0; i < a.length(); i++) {
                    if (i > 0) b.append(',');
                    append(b, a.get(i));
                }
                b.append(']');
            } else if (v instanceof JSONObject) {
                JSONObject o = (JSONObject) v;
                List<String> keys = new ArrayList<>();
                for (Iterator<String> it = o.keys(); it.hasNext();) keys.add(it.next());
                keys.sort(GoJson::compareUnicode);
                fields(b, o, keys);
            } else throw invalid();
        }
        // UTF-8 lexicographic order is Unicode scalar order for valid strings.
        private static int compareUnicode(String a, String b) {
            int i = 0, j = 0;
            while (i < a.length() && j < b.length()) {
                int x = a.codePointAt(i), y = b.codePointAt(j);
                if (x != y) return Integer.compare(x, y);
                i += Character.charCount(x);
                j += Character.charCount(y);
            }
            return Integer.compare(a.length() - i, b.length() - j);
        }
        private static StringBuilder appendQuoted(StringBuilder b, String s) {
            b.append('"');
            for (int i = 0; i < s.length(); i++) {
                char c = s.charAt(i);
                switch (c) {
                    case '"': b.append("\\\""); break;
                    case '\\': b.append("\\\\"); break;
                    case '\b': b.append("\\b"); break;
                    case '\f': b.append("\\f"); break;
                    case '\n': b.append("\\n"); break;
                    case '\r': b.append("\\r"); break;
                    case '\t': b.append("\\t"); break;
                    default:
                        if (c < 0x20 || c == '<' || c == '>' || c == '&' || c == 0x2028 || c == 0x2029) {
                            b.append("\\u");
                            for (int shift = 12; shift >= 0; shift -= 4) b.append(HEX.charAt((c >> shift) & 15));
                        } else if (Character.isHighSurrogate(c) && i + 1 < s.length() &&
                                Character.isLowSurrogate(s.charAt(i + 1))) {
                            b.append(c).append(s.charAt(++i));
                        } else if (Character.isSurrogate(c)) b.append("\\ufffd");
                        else b.append(c);
                }
            }
            return b.append('"');
        }
        private static String float64(double d) throws MobileSyncV4.SafeError {
            require(Double.isFinite(d));
            if (d == 0) return Double.doubleToRawLongBits(d) < 0 ? "-0" : "0";
            double abs = Math.abs(d);
            if (abs <= MobileSyncV4.JS_MAX && d == (long) d) return Long.toString((long) d);
            BigDecimal exact = new BigDecimal(d), candidate = null;
            for (int digits = 1; digits <= 17; digits++) {
                BigDecimal nearest = exact.round(new MathContext(digits, RoundingMode.HALF_EVEN));
                if (nearest.doubleValue() == d) { candidate = nearest; break; }
                // The midpoint interval need not be symmetric for exact powers of two.
                BigDecimal low = exact.round(new MathContext(digits, RoundingMode.FLOOR));
                BigDecimal high = exact.round(new MathContext(digits, RoundingMode.CEILING));
                if (low.doubleValue() == d) { candidate = low; break; }
                if (high.doubleValue() == d) { candidate = high; break; }
            }
            require(candidate != null);
            candidate = candidate.stripTrailingZeros();
            if (abs >= 1e-6 && abs < 1e21) return candidate.toPlainString();
            String digits = candidate.unscaledValue().abs().toString();
            int exp = digits.length() - candidate.scale() - 1;
            return (d < 0 ? "-" : "") + digits.charAt(0) + (digits.length() > 1 ? "." + digits.substring(1) : "") +
                "e" + (exp >= 0 ? "+" : "") + exp;
        }
    }
}
