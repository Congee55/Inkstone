// SPDX-License-Identifier: GPL-3.0-only
package io.github.congee55.inkstone.android;

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.util.*;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import javax.net.ssl.HttpsURLConnection;
import org.json.*;

final class MobileShare {
    static final int LIMIT=1<<20;
    static final String PATH="/api/inkstone/v1/share", INVALID="分享结果无法核实，请重新查询。";
    static final class ShareError extends IOException {
        ShareError(String s){super(s);}
    }
    static ShareError err(String s){return new ShareError(s);}
    private static final Set<String> TAGS=new HashSet<>(Arrays.asList(("p br strong b em i u s del sub sup code pre blockquote hr h1 h2 h3 h4 h5 h6 mark "+
        "table thead tbody tfoot tr th td ul li ol details summary span div").split(" ")));
    private static final SecureRandom NONCE=new SecureRandom();
    static final class Wire {
        final String endpoint,action,scope;
        final byte[] body;
        final JSONObject expected;
        Wire(String e,byte[] b,JSONObject a){endpoint=e;body=b;expected=a;action=a.optString("action");scope=a.optString("scope");}
    }
    static String server(String raw)throws ShareError {
        String s=raw.trim().toLowerCase(Locale.ROOT);
        if(s.length()>270||!s.matches("https://[a-z0-9.-]+(?::443)?/?"))throw err("请填写分享服务的公开 HTTPS 根地址。");
        String host=s.substring(8).replaceAll(":443/?$|/$","");
        String[] labels=host.split("\\.",-1);
        if(labels.length<2||host.length()>253||!labels[labels.length-1].matches("[a-z][a-z0-9-]*")||!MobileNetwork.validHost(host))
            throw err("请填写分享服务的公开域名，不使用 IP 地址。");
        for(String x:new String[]{"localhost","local","internal","home","lan","test","invalid","example","onion"})
            if(host.endsWith("."+x))throw err("请使用可公开访问的 HTTPS 域名。");
        return "https://"+host;
    }
    static boolean token(String s,int n){return s.length()==n&&s.matches("[a-f0-9]+");}
    static boolean alias(String s){return s.isEmpty()||!token(s,32)&&s.matches("[a-z0-9][a-z0-9-]{1,38}[a-z0-9]");}
    static String asString(JSONObject o,String k)throws ShareError{
        Object v=o.opt(k);if(v instanceof String)return (String)v;
        throw err("分享参数无效，请重新打开分享面板。");
    }
    static long number(JSONObject o,String k)throws ShareError{
        Object v=o.opt(k);if(v instanceof Integer||v instanceof Long)return ((Number)v).longValue();
        throw err("分享参数无效，请重新打开分享面板。");
    }
    static void tree(JSONArray a,int depth,int[] count)throws Exception{
        if(depth>48||a.length()>60000-count[0])throw err("分享正文结构过深或过长，请改用离线副本。");
        count[0]+=a.length();
        for(int i=0;i<a.length();i++){
            Object n=a.get(i);if(n instanceof String)continue;
            if(!(n instanceof JSONArray))throw err("分享正文格式无效。");
            JSONArray pair=(JSONArray)n;
            if(pair.length()!=2||!TAGS.contains(pair.optString(0))||!(pair.opt(1) instanceof JSONArray))
                throw err("分享正文格式无效。");
            tree(pair.getJSONArray(1),depth+1,count);
        }
    }
    static Wire wire(JSONObject request)throws Exception{
        String origin=server(asString(request,"server")),secret=asString(request,"secret");
        if(!token(secret,64))throw err("请填写分享服务专用的 64 位小写十六进制发布密钥。");
        JSONObject p=request.optJSONObject("payload");
        if(p==null)throw err("分享参数无效。");
        String op=asString(p,"action"), scope=asString(p,"scope");
        if(!token(scope,64))throw err("笔记分享标识无效。");
        JSONObject out=new JSONObject().put("action",op).put("scope",scope);
        if("status".equals(op)||"list".equals(op)){
            if("list".equals(op)){
                long offset=number(p,"offset");if(offset<0||offset>1_000_000)throw err("分享页码无效。");
                out.put("offset",offset);
            }
        }else{
            if(!Boolean.TRUE.equals(request.opt("confirmed")))throw err("请在预览后明确确认分享操作。");
            String version=asString(p,"version");
            if("revoke".equals(op)){
                if(!token(version,32))throw err("链接版本无效，请先查询。");
                out.put("version",version);
            }else if("publish".equals(op)){
                String title=asString(p,"title"),md=asString(p,"markdown"),pass=asString(p,"password"),slug=asString(p,"alias");
                if (secret.equals(pass)) throw err("访问密码不能与发布密钥相同。");
                long days=number(p,"days"); JSONArray content=p.optJSONArray("tree");
                if((!version.isEmpty()&&!token(version,32))||title.trim().isEmpty()||title.length()>160||md.trim().isEmpty()||
                    !alias(slug)||(days!=0&&days!=1&&days!=7&&days!=30)||
                    (!pass.isEmpty()&&(pass.codePointCount(0,pass.length())<10||pass.length()>128))||content==null||
                    !(p.opt("brand") instanceof Boolean)||!(p.opt("showTime") instanceof Boolean))throw err("请核对正文、地址、密码和有效期。");
                tree(content,0,new int[]{0});
                out.put("version",version).put("title",title).put("markdown",md).put("tree",content)
                    .put("password",pass).put("alias",slug).put("days",days).put("brand",p.optBoolean("brand")).put("showTime",p.optBoolean("showTime"));
            }else throw err("分享操作无效。");
        }
        String json=out.toString();
        if(json.contains(secret))throw err("待发送内容包含发布密钥，未提交。");
        byte[] b=json.getBytes(StandardCharsets.UTF_8);
        if(b.length>LIMIT)throw err("分享文本超出 1 MiB，请改用离线副本。");
        return new Wire(origin+PATH,b,out);
    }
    static String auth(Wire w,String secret,long timestamp,byte[] nonce)throws Exception{
        String n=hex(nonce);
        Mac h=Mac.getInstance("HmacSHA256");
        h.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8),"HmacSHA256"));
        String message="POST\n"+w.endpoint+"\n"+timestamp+"\n"+n+"\n"+hex(MessageDigest.getInstance("SHA-256").digest(w.body));
        return "Inkstone-v1 "+timestamp+":"+n+":"+hex(h.doFinal(message.getBytes(StandardCharsets.UTF_8)));
    }
    private static String hex(byte[] bytes){
        StringBuilder s=new StringBuilder(bytes.length*2);
        String chars="0123456789abcdef";
        for(byte b:bytes)s.append(chars.charAt((b&255)>>>4)).append(chars.charAt(b&15));
        return s.toString();
    }
    static boolean usable(InetAddress ip){
        if(ip.isAnyLocalAddress()||ip.isLoopbackAddress()||ip.isLinkLocalAddress()||ip.isSiteLocalAddress()||ip.isMulticastAddress())return false;
        byte[] b=ip.getAddress();
        int x=b[0]&255,y=b[1]&255,z=b[2]&255;
        if(b.length==4)return x!=0&&x<224&&!(x==100&&y>=64&&y<=127)&&!(x==192&&(y==0||y==168))&&!(x==198&&(y==18||y==19||y==51&&z==100))&&!(x==203&&y==0&&z==113);
        return (x&224)==32&&!(x==32&&(y==2||y==1&&((b[2]&255)<=1||(b[2]&255)==13&&(b[3]&255)==184)));
    }
    static JSONObject run(JSONObject request)throws Exception{
        Wire w=wire(request); URL url=URI.create(w.endpoint).toURL();
        byte[] n=new byte[16];NONCE.nextBytes(n);
        HttpsURLConnection c=null;
        try{
            InetAddress[] targets=InetAddress.getAllByName(url.getHost());
            if(targets.length==0)throw err("分享服务域名无法解析。");
            for(InetAddress ip:targets)if(!usable(ip))throw err("分享服务不能指向内网或本机。");
            c=(HttpsURLConnection)url.openConnection(Proxy.NO_PROXY);
            c.setInstanceFollowRedirects(false);c.setConnectTimeout(6000);c.setReadTimeout(6500);c.setUseCaches(false);
            c.setRequestMethod("POST");c.setDoOutput(true);c.setFixedLengthStreamingMode(w.body.length);
            c.setRequestProperty("Content-Type","application/json");
            c.setRequestProperty("Accept","application/json");
            c.setRequestProperty("Accept-Encoding","identity");
            c.setRequestProperty("Authorization",auth(w,asString(request,"secret"),System.currentTimeMillis(),n));
            try(OutputStream os=c.getOutputStream()){os.write(w.body);}
            int status=c.getResponseCode();
            if(status==401||status==403)throw err("分享认证未通过，请核对专用密钥和系统时间。");
            if(status==409)throw err("链接版本或短地址已变化，请重新查询。");
            if(status==413)throw err("分享正文过长，请改用离线副本。");
            if(status>=300&&status<400)throw err("服务要求跳转，未转发请求。请填写最终 HTTPS 根地址。");
            if(status!=200)throw err("分享服务返回 HTTP "+status+"，请查询确认。");
            String media=c.getContentType();
            if(media==null||!media.toLowerCase(Locale.ROOT).matches("application/json(?:;.*)?"))throw err(INVALID);
            byte[] raw;
            try(InputStream in=c.getInputStream()){raw=MobileNetwork.readBounded(in,65536);}
            return outcome(w,MobileSyncV4.parse(raw));
        }catch(ShareError e){throw e;}catch(Exception ignored){throw err("无法核实分享服务结果，请检查网络后重新查询。");}
        finally{if(c!=null)c.disconnect();}
    }
    static JSONObject outcome(Wire w,JSONObject o)throws Exception{
        if("list".equals(w.action)){
            JSONArray a=o.optJSONArray("items");if(a==null||a.length()>30||!(o.opt("more") instanceof Boolean))throw err(INVALID);
            JSONArray out=new JSONArray();
            for(int i=0;i<a.length();i++)out.put(item(a.getJSONObject(i)));
            return new JSONObject().put("items",out).put("more",o.optBoolean("more"));
        }else if("revoke".equals(w.action)){
            if(!Boolean.TRUE.equals(o.opt("revoked")))throw err(INVALID);
            return new JSONObject().put("revoked",true);
        }
        if(!o.has("item"))throw err(INVALID);
        if(o.isNull("item")&&"status".equals(w.action))return new JSONObject().put("item",JSONObject.NULL);
        JSONObject i=item(o.getJSONObject("item"));
        if(!w.scope.equals(i.optString("scope")))throw err(INVALID);
        JSONObject e=w.expected;
        if("publish".equals(w.action)&&(i.optString("version").equals(e.optString("version"))||
            !i.optString("title").equals(e.optString("title"))||!i.optString("alias").equals(e.optString("alias"))||
            !e.optString("password").isEmpty()&&!i.optBoolean("locked")||e.optLong("days")>0&&i.optLong("until")<=i.optLong("published")))throw err(INVALID);
        return new JSONObject().put("item",i);
    }
    private static JSONObject item(JSONObject i)throws Exception{
        String id=asString(i,"id"),scope=asString(i,"scope"),ver=asString(i,"version"),title=asString(i,"title"),alias=asString(i,"alias");
        long until=number(i,"until"),published=number(i,"published"),views=number(i,"views");
        if(!token(id,32)||!token(scope,64)||!token(ver,32)||title.trim().isEmpty()||title.length()>160||!alias(alias)||
            until<0||published<=0||views<0||!(i.opt("locked") instanceof Boolean))throw err(INVALID);
        return new JSONObject().put("id",id).put("scope",scope).put("version",ver).put("title",title).put("alias",alias)
            .put("until",until).put("published",published).put("views",views).put("locked",i.optBoolean("locked"));
    }
}
