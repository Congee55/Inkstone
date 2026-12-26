// SPDX-License-Identifier: GPL-3.0-only
package io.github.congee55.inkstone.android;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.StringReader;
import java.net.ConnectException;
import java.net.SocketTimeoutException;
import java.net.UnknownHostException;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.cert.CertPathValidatorException;
import java.security.cert.CertificateException;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLException;
import javax.net.ssl.SSLHandshakeException;
import javax.net.ssl.SSLPeerUnverifiedException;
import javax.xml.parsers.SAXParserFactory;
import org.xml.sax.Attributes;
import org.xml.sax.InputSource;
import org.xml.sax.SAXException;
import org.xml.sax.SAXParseException;
import org.xml.sax.XMLReader;
import org.xml.sax.helpers.DefaultHandler;

/** User-facing diagnostics only. Never echo an upstream response, exception message, URL or header. */
final class MobileSyncDiagnostics {
    static final int MAX_ERROR_BYTES = 8192;
    private MobileSyncDiagnostics() {}

    /** Caller owns the stream and transport; accepted only for S3/R2 authentication failures. */
    static String authorization(boolean s3, boolean write, int status, InputStream error) {
        return authorization(s3, write, status, error, Long.MAX_VALUE);
    }

    /** Connection's enforced read timeout applies. Caller must still disconnect the connection. */
    static String authorizationResponse(boolean s3, boolean write, int status, HttpsURLConnection response, long deadline) {
        if (s3 && response != null && deadline - System.nanoTime() > 0) {
            try {
                if (response.getContentLengthLong() <= MAX_ERROR_BYTES)
                    return authorization(true, write, status, response.getErrorStream(), deadline);
            } catch (RuntimeException ignored) { /* No diagnostic reads are required for safety. */ }
        }
        return authorization(s3, write, status, null, deadline);
    }

    private static String authorization(boolean s3, boolean write, int status, InputStream error, long deadline) {
        String operation = write ? "写入" : "读取";
        String http = status == 401 ? "401" : "403";
        if (!s3) {
            return "WebDAV 拒绝" + operation + "（HTTP " + http + "）。请核对用户名、应用密码和目录权限。";
        }
        String code = s3Code(error, deadline);
        String fixedCode;
        switch (code) {
            case "InvalidAccessKeyId": case "SignatureDoesNotMatch": case "RequestTimeTooSkewed":
            case "RequestExpired": case "InvalidToken": case "ExpiredToken": case "TokenRefreshRequired":
            case "AuthorizationHeaderMalformed": case "InvalidRegion": case "AccessDenied":
            case "AllAccessDisabled": fixedCode = code; break;
            default: fixedCode = "";
        }
        String prefix = "S3 / R2 拒绝" + operation + "（HTTP " + http
            + (fixedCode.isEmpty() ? "" : " · " + fixedCode) + "）。";
        switch (code) {
            case "InvalidAccessKeyId":
                return prefix + "服务未识别访问密钥 ID；请核对账号，并确认填写的是对象存储 S3 访问密钥。";
            case "SignatureDoesNotMatch":
                return prefix + "服务未通过请求签名校验；请核对密钥配对、S3 API 地址和区域。";
            case "RequestTimeTooSkewed":
            case "RequestExpired":
                return prefix + "服务认为请求时间无效；请开启系统自动日期与时间后重试。";
            case "InvalidToken":
            case "ExpiredToken":
            case "TokenRefreshRequired":
                return prefix + "服务未接受临时凭据；请检查会话令牌是否缺失或已过期。";
            case "AuthorizationHeaderMalformed":
            case "InvalidRegion":
                return prefix + "服务不接受该请求的签名参数；请核对 S3 API 地址和区域（Cloudflare R2 通常使用 auto）。";
            case "AccessDenied":
            case "AllAccessDisabled":
                return prefix + "请检查该存储桶和对象范围内的" + operation + "权限；不要把存储桶改为公开。";
            default:
                return prefix + "请核对 S3 API 地址、访问密钥和目标权限；不要把存储桶改为公开。";
        }
    }

    /** Returns a fixed hint for recognized transport categories, or null for the caller's fallback. */
    static String transport(Throwable failure, boolean write) {
        boolean ssl = false, handshake = false, peer = false, certificate = false;
        boolean dns = false, timeout = false, connect = false;
        for (int depth = 0; failure != null && depth < 10; ++depth, failure = failure.getCause()) {
            ssl |= failure instanceof SSLException;
            handshake |= failure instanceof SSLHandshakeException;
            peer |= failure instanceof SSLPeerUnverifiedException;
            certificate |= failure instanceof CertificateException || failure instanceof CertPathValidatorException;
            dns |= failure instanceof UnknownHostException;
            timeout |= failure instanceof SocketTimeoutException;
            connect |= failure instanceof ConnectException;
        }
        String suffix = write ? "未确认上传结果，请检查同步状态后再重试。" : "未导入任何内容。";
        if (peer || certificate)
            return "HTTPS 证书或站点身份验证失败。请核对服务地址、系统日期和证书信任设置；不会跳过验证。" + suffix;
        if (handshake)
            return "无法建立 HTTPS 安全连接。请检查服务证书、系统时间和网络；不会降低验证要求。" + suffix;
        if (ssl)
            return "HTTPS 安全连接中断。请检查服务和网络后重试。" + suffix;
        if (dns)
            return "无法解析同步服务地址。请核对地址及当前网络。" + suffix;
        if (timeout)
            return "连接或读写超时。请检查网络。" + suffix;
        if (connect)
            return "无法连接同步服务。请确认服务在线，并检查当前网络。" + suffix;
        return null;
    }

    private static String s3Code(InputStream in, long deadline) {
        if (in == null) return "";
        try {
            ByteArrayOutputStream body = new ByteArrayOutputStream(1024);
            byte[] part = new byte[1024];
            while (body.size() <= MAX_ERROR_BYTES) {
                if (deadline != Long.MAX_VALUE && deadline - System.nanoTime() <= 0) return "";
                int count = in.read(part, 0, Math.min(part.length, MAX_ERROR_BYTES + 1 - body.size()));
                if (count < 0) break;
                if (count == 0 || count > MAX_ERROR_BYTES - body.size()) return "";
                body.write(part, 0, count);
            }
            if (deadline != Long.MAX_VALUE && deadline - System.nanoTime() <= 0) return "";
            String xml = StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(body.toByteArray())).toString();
            if (xml.startsWith("\ufeff")) xml = xml.substring(1);
            // Canonical APIs do not need a DTD, comments or CDATA. Reject markup declarations
            // before exercising any parser, regardless of parser/provider feature support.
            if (xml.contains("<!")) return "";
            SAXParserFactory factory = SAXParserFactory.newInstance();
            factory.setNamespaceAware(true);
            XMLReader reader = factory.newSAXParser().getXMLReader();
            ErrorCode handler = new ErrorCode();
            reader.setContentHandler(handler);
            reader.setErrorHandler(handler);
            reader.setEntityResolver((publicId, systemId) -> { throw new SAXException(); });
            reader.parse(new InputSource(new StringReader(xml)));
            return handler.code.toString().trim();
        } catch (Exception ignored) {
            // Malformed, unknown, unsupported or interrupted responses all get the same safe hint.
            return "";
        }
    }

    private static final class ErrorCode extends DefaultHandler {
        int depth;
        boolean found, reading;
        final StringBuilder code = new StringBuilder(40);
        @Override public void startElement(String uri, String local, String qualified, Attributes attrs) throws SAXException {
            ++depth;
            if (depth > 12 || reading || (depth == 1 && !"Error".equals(local))) throw new SAXException();
            if (depth == 2 && "Code".equals(local)) {
                if (found) throw new SAXException();
                found = reading = true;
            }
        }
        @Override public void characters(char[] chars, int start, int length) throws SAXException {
            if (!reading) return;
            if (length > 64 - code.length()) throw new SAXException();
            code.append(chars, start, length);
        }
        @Override public void endElement(String uri, String local, String qualified) {
            if (depth == 2 && reading) reading = false;
            --depth;
        }
        @Override public void error(SAXParseException e) throws SAXException { throw e; }
        @Override public void fatalError(SAXParseException e) throws SAXException { throw e; }
    }
}
