// SPDX-License-Identifier: GPL-3.0-only
package io.github.congee55.inkstone.android;

import android.util.JsonReader;
import android.util.JsonToken;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.*;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import javax.net.ssl.HttpsURLConnection;
import org.json.*;

/** A manual, copy-only pull from the exact desktop Generation v2 object layout. */
final class MobileSyncV4 {
    static final int BATCH=10, MANIFEST=8<<20, WORK_BYTES=26<<20, BODY=512<<10, AUTO_ORIGINAL=6<<20, AUTO_ENCODED=11<<20;
    static final long JS_MAX=9007199254740991L;
    static final String BAD="远端清单、笔记或附件没有通过完整性检查。没有导入任何内容。";
    private static final String EMPTY="e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
    private static final DateTimeFormatter TIME=DateTimeFormatter.ofPattern("uuuuMMdd'T'HHmmss'Z'",Locale.ROOT).withZone(ZoneOffset.UTC);
    static final String ASSET="[0-9a-f]{64}\\.[a-z0-9]{2,6}";
    private MobileSyncV4(){}

    static boolean id(String s) {return s.matches("[a-z0-9][a-z0-9_-]{0,79}")&&!s.matches("con|prn|aux|nul|com[0-9]|lpt[0-9]");}
    static boolean hash(String s){return s.matches("[0-9a-f]{64}");}
    static final class SafeError extends IOException { SafeError(String message){super(message);} }
    static void require(boolean truth) throws SafeError {if(!truth)throw fail(BAD);}
    static SafeError fail(String s){return new SafeError(s);}
    private static String hex(byte[] a){char[] out=new char[a.length*2];String alphabet="0123456789abcdef";for(int i=0;i<a.length;i++){out[i*2]=alphabet.charAt((a[i]&255)>>>4);out[i*2+1]=alphabet.charAt(a[i]&15);}return new String(out);}
    static String sha(byte[] a)throws Exception{return hex(MessageDigest.getInstance("SHA-256").digest(a));}
    static byte[] utf(String s){return s.getBytes(StandardCharsets.UTF_8);}
    static byte[] mac(byte[] k,String m)throws Exception{Mac mac=Mac.getInstance("HmacSHA256");mac.init(new SecretKeySpec(k,"HmacSHA256"));return mac.doFinal(utf(m));}
    // AWS Signature V4, equivalent to Windows signInkS3Hash for object GET.
    private static String encodePath(String decoded) {
        StringBuilder out=new StringBuilder();
        String hex="0123456789ABCDEF";
        for(byte b:utf(decoded)){int c=b&255;
            if(c>='A'&&c<='Z'||c>='a'&&c<='z'||c>='0'&&c<='9'||"-_.~/".indexOf(c)>=0)out.append((char)c);
            else out.append('%').append(hex.charAt(c>>>4)).append(hex.charAt(c&15));
        }
        return out.toString();
    }
    static URI objectBase(String input,boolean s3)throws Exception {
        String s=input.trim();
        if(s.length()>2048||s.matches("(?s).*[\\\\%]2[fF].*")||s.indexOf('\\')>=0)throw fail("请填写不含密钥或查询参数的 HTTPS 地址。");
        URI d=new URI(s.replace(" ","%20"));
        String p=d.getPath();
        if(!"https".equalsIgnoreCase(d.getScheme())||d.getHost()==null||d.getPort()==0||d.getPort()>65535||
           d.getRawUserInfo()!=null||d.getRawQuery()!=null||d.getRawFragment()!=null||p==null||
           !p.equals(d.normalize().getPath())||p.contains("//")||p.indexOf('\\')>=0||p.indexOf('%')>=0||
           p.matches("(?s).*\\p{Cntrl}.*")||!StandardCharsets.UTF_8.newEncoder().canEncode(p))
            throw fail("请填写合法的 HTTPS 地址，不含密钥、查询参数或相对路径。");
        if(s3&&(p.isEmpty()||"/".equals(p)))throw fail("请填写 Windows 配置中的完整 S3/R2 对象地址。");
        if(p.isEmpty()||!s3&&("/dav".equals(p)||"/webdav".equals(p)))p+="/";
        if(p.endsWith(".v2")||p.endsWith(".v2/"))p=p.endsWith("/")?p:p+"/";
        else {
            if(p.endsWith("/"))p+="inkstone.json";
            p+=".v2/";
        }
        if(s3&&d.getHost().toLowerCase(Locale.ROOT).endsWith(".r2.cloudflarestorage.com")&&p.substring(1,p.length()-1).indexOf('/')<0)
            throw fail("R2 地址需要包含存储桶名和对象名。");
        return URI.create("https://"+d.getHost()+(d.getPort()<0||d.getPort()==443 ? "" : ":"+d.getPort())+encodePath(p));
    }

    static Map<String,String> signing(URI u,String region,String key,String secret,String session,Instant now)throws Exception {
        return signing(u,region,key,secret,session,now,"GET",EMPTY,Collections.emptyMap());
    }

    static Map<String,String> signing(URI u,String region,String key,String secret,String session,Instant now,
            String method,String digest,Map<String,String> conditions)throws Exception {
        String ts=TIME.format(now), stamp=ts.substring(0,8), scope=stamp+"/"+region+"/s3/aws4_request";
        SortedMap<String,String> headers=new TreeMap<>();
        headers.put("host",u.getRawAuthority());headers.put("x-amz-content-sha256",digest);headers.put("x-amz-date",ts);headers.putAll(conditions);
        if(!session.isEmpty())headers.put("x-amz-security-token",session);
        String signed=String.join(";",headers.keySet());
        StringBuilder block=new StringBuilder();
        for(Map.Entry<String,String> h:headers.entrySet())block.append(h.getKey()).append(':').append(h.getValue()).append('\n');
        String canon=method+"\n"+u.getRawPath()+"\n\n"+block+"\n"+signed+"\n"+digest;
        byte[] k=mac(utf("AWS4"+secret),stamp);k=mac(k,region);k=mac(k,"s3");k=mac(k,"aws4_request");
        headers.remove("host"); // TLS connection writes the identical host header.
        headers.put("Authorization","AWS4-HMAC-SHA256 Credential="+key+"/"+scope+", SignedHeaders="+signed+
            ", Signature="+hex(mac(k,"AWS4-HMAC-SHA256\n"+ts+"\n"+scope+"\n"+sha(utf(canon)))));
        Arrays.fill(k,(byte)0);
        return headers;
    }

    static final class ObjectRead {
        final byte[] bytes;
        final String tag;
        ObjectRead(byte[] bytes,String tag){this.bytes=bytes;this.tag=tag;}
    }

    static final class Reader {
        final boolean s3;
        final URI base;
        final String region,key,secret,session;
        final long deadline;
        int consumed;
        Reader(JSONObject q)throws Exception{this(q,false);}
        Reader(JSONObject q,boolean writable)throws Exception{
            deadline=System.nanoTime()+(writable?65L:34L)*1_000_000_000L;
            String kind=q.optString("provider");
            if(!"webdav".equals(kind)&&!"s3".equals(kind))throw fail("请选择 WebDAV 或 S3 / R2。");
            s3="s3".equals(kind);base=objectBase(q.optString("endpoint"),s3);
            String r=q.optString("region").trim();
            region=r.isEmpty()&&base.getHost().toLowerCase(Locale.ROOT).endsWith(".r2.cloudflarestorage.com")?"auto":r;
            key=q.optString("key");secret=q.optString("secret");session=q.optString("session").trim();
            if(s3&&(!region.matches("[a-z0-9-]{1,48}")||!key.matches("[A-Za-z0-9_+=,.@-]{1,256}")||secret.isEmpty()||secret.length()>512||
                session.length()>8192||(!session.isEmpty()&&!session.matches("[!-~]+"))))
                throw fail("请检查 S3 区域、访问密钥、秘密密钥或会话令牌。");
            if(!s3&&(key.length()>256||key.indexOf(':')>=0||key.matches("(?s).*\\p{Cntrl}.*")||secret.length()>1024||(key.isEmpty()&&!secret.isEmpty())))
                throw fail("请检查 WebDAV 用户名与应用密码。");
        }
        private HttpsURLConnection open(String object,String method,Map<String,String> conditions,String digest)throws Exception{
            require(object.equals("manifest.json")||object.equals("conditions.json")||object.matches("note-[0-9a-f]{64}\\.json|asset-"+ASSET));
            URI target=base.resolve(object);
            if(System.nanoTime()>deadline)throw fail("本次同步超时，请重试。");
            HttpsURLConnection c=(HttpsURLConnection)target.toURL().openConnection(Proxy.NO_PROXY);
            c.setInstanceFollowRedirects(false);c.setConnectTimeout(5000);c.setReadTimeout(5000);c.setUseCaches(false);c.setRequestMethod(method);
            c.setRequestProperty("Accept-Encoding","identity");
            c.setRequestProperty("Cache-Control","no-cache");
            if(s3)signing(target,region,key,secret,session,Instant.now(),method,digest,conditions).forEach(c::setRequestProperty);
            else {
                conditions.forEach(c::setRequestProperty);
                if(!key.isEmpty())c.setRequestProperty("Authorization","Basic "+Base64.getEncoder().encodeToString(utf(key+":"+secret)));
            }
            return c;
        }

        int put(String object,byte[] bytes,String expected)throws Exception{
            require(expected.isEmpty()||MobileSyncWrite.strong(expected));
            Map<String,String> headers=new TreeMap<>();
            headers.put(expected.isEmpty()?"if-none-match":"if-match",expected.isEmpty()?"*":expected);
            headers.put("content-type",object.endsWith(".json")?"application/json":"application/octet-stream");
            HttpsURLConnection c=open(object,"PUT",headers,sha(bytes));
            try{
                c.setDoOutput(true);c.setFixedLengthStreamingMode(bytes.length);
                try(OutputStream out=c.getOutputStream()){out.write(bytes);}
                int status=c.getResponseCode();
                if(status==412||status>=200&&status<300)return status;
                if(status==401||status==403)throw fail(MobileSyncDiagnostics.authorizationResponse(s3,true,status,c,deadline));
                if(status>=300&&status<400)throw fail("同步地址要求跳转，已停止，未转发凭据。");
                throw fail("远端写入失败（HTTP "+status+"）。");
            }catch(IOException e){
                String hint=MobileSyncDiagnostics.transport(e,true);
                if(hint!=null)throw fail(hint);
                throw e;
            }finally{c.disconnect();}
        }

        byte[] get(String object,int cap)throws Exception{return read(object,cap,false).bytes;}
        ObjectRead read(String object,int cap,boolean absentAllowed)throws Exception{
            if(cap<0)throw fail("读取超出本次容量上限。");
            HttpsURLConnection c=open(object,"GET",Collections.emptyMap(),EMPTY);
            try{
                int status=c.getResponseCode();
                if(status==401||status==403)throw fail(MobileSyncDiagnostics.authorizationResponse(s3,false,status,c,deadline));
                if(status==404&&absentAllowed)return new ObjectRead(null,"");
                if(status==404)throw fail("未找到对应的同步对象。请核对地址，先在 Windows 发布到该目标。");
                if(status>=300&&status<400)throw fail("服务器要求跳转，已停止。请填写最终 HTTPS 地址和区域。");
                if(status!=200)throw fail("读取失败（HTTP "+status+"）。没有导入任何内容。");
                long declared=c.getContentLengthLong();
                cap=Math.min(cap,WORK_BYTES-consumed);
                if(declared>cap)throw fail("这批资源超过手机安全读取上限。请减少每批数量，或从 Windows 导出备份。");
                ByteArrayOutputStream data=new ByteArrayOutputStream();
                try(InputStream in=c.getInputStream()){
                    byte[] buf=new byte[8192];
                    for(int n;(n=in.read(buf))!=-1;){
                        if(n>cap-data.size()||System.nanoTime()>deadline)throw fail("读取超出本次容量或时间上限，请减少每批数量后重试。");
                        data.write(buf,0,n);
                    }
                }
                require(declared<0||data.size()==declared);
                consumed+=data.size();
                return new ObjectRead(data.toByteArray(),c.getHeaderField("ETag"));
            } catch(IOException e){
                String hint=MobileSyncDiagnostics.transport(e,false);
                if(hint!=null)throw fail(hint);
                throw e;
            }
            finally {c.disconnect();}
        }
    }

    static JSONObject parse(byte[] b)throws Exception{
        try(JsonReader r=new JsonReader(new InputStreamReader(new ByteArrayInputStream(b),StandardCharsets.UTF_8.newDecoder()))){
            r.setLenient(false);
            Object o=value(r,0,new int[]{0});
            require(o instanceof JSONObject&&r.peek()==JsonToken.END_DOCUMENT);return (JSONObject)o;
        }
    }
    private static Object value(JsonReader r,int depth,int[] seen)throws Exception{
        require(depth<=100&&++seen[0]<=400_000);
        switch(r.peek()){
            case BEGIN_OBJECT:{
                JSONObject o=new JSONObject();r.beginObject();while(r.hasNext()){String k=r.nextName();require(!o.has(k));o.put(k,value(r,depth+1,seen));}r.endObject();return o;
            }
            case BEGIN_ARRAY:{
                JSONArray a=new JSONArray();r.beginArray();while(r.hasNext())a.put(value(r,depth+1,seen));r.endArray();return a;
            }
            case BOOLEAN:return r.nextBoolean();
            case STRING:return r.nextString();
            case NUMBER:{
                String n=r.nextString();
                if(n.matches("-?(0|[1-9][0-9]{0,17})"))return Long.parseLong(n);
                double v=Double.parseDouble(n);require(Double.isFinite(v));return v;
            }
            case NULL:r.nextNull();return JSONObject.NULL;
            default:throw fail(BAD);
        }
    }
    static void only(JSONObject o,String allowed)throws Exception{
        Iterator<String> keys=o.keys();while(keys.hasNext())require(allowed.contains(" "+keys.next()+" "));
    }
    static String str(JSONObject o,String key,int max)throws Exception{
        Object v=o.get(key);require(v instanceof String);String s=(String)v;
        require(s.length()<=max&&StandardCharsets.UTF_8.newEncoder().canEncode(s));return s;
    }
    static long integer(JSONObject o,String key,long fallback)throws Exception{
        if(!o.has(key))return fallback;
        Object v=o.get(key);require(v instanceof Long||v instanceof Integer);long n=((Number)v).longValue();require(n>=0&&n<=JS_MAX);return n;
    }
    static Set<String> assets(JSONObject e)throws Exception{
        Set<String> ids=new TreeSet<>();
        if(!e.has("assets"))return ids;
        JSONArray a=e.getJSONArray("assets");require(a.length()<=2048);String prior="";
        for(int i=0;i<a.length();i++){Object v=a.get(i);require(v instanceof String);String s=(String)v;require(s.matches(ASSET)&&prior.compareTo(s)<0);ids.add(s);prior=s;}
        return ids;
    }
    static void validateFolders(JSONArray a)throws Exception{
        require(a.length()<=5000);Set<String> seen=new HashSet<>();
        for(int i=0;i<a.length();i++){Object v=a.get(i);require(v instanceof String);String s=(String)v;require(!s.isEmpty()&&s.length()<=1024&&!s.matches("(?s).*[\\x00\\r\\n].*")&&seen.add(s));}
    }

    private static void inline(JSONObject n,Reader rd,Set<String> expected,Set<String> refs,Map<String,String> data,Map<String,Long> sizes,int[] encoded,boolean auto)throws Exception{
        String type=str(n,"type",100);
        if("image".equals(type)||"attachment".equals(type)){
            boolean image="image".equals(type);
            JSONObject a=n.getJSONObject("attrs");
            String id=str(a,"assetId",80), mime=str(a,"mime",150);
            long size=integer(a,"size",-1);
            require(id.matches(ASSET)&&expected.contains(id)&&size>=0&&mime.matches("[A-Za-z0-9_.+-]+/[A-Za-z0-9_.+-]+")&&
                (!image||mime.matches("image/(png|jpeg|gif|webp)")));
            if(size>AUTO_ORIGINAL)throw fail("单个原件超过 Android 的 6 MiB 安全上限，本篇未同步。请在 Windows 核对并导出原件。");
            refs.add(id);
            if(sizes.containsKey(id))require(sizes.get(id)==size);
            String encodedAsset=data.get(id);
            int len=(Math.toIntExact(size)+2)/3*4;
            if(len>AUTO_ENCODED-encoded[0])throw fail("本批原件合计超过手机传输预算，本批未应用。请减少副本预览数量，或在 Windows 导出原件备份。");
            if(encodedAsset==null){
                byte[] raw=rd.get("asset-"+id,(int)size);
                require(raw.length==size&&sha(raw).equals(id.substring(0,64)));
                encodedAsset=Base64.getEncoder().encodeToString(raw);data.put(id,encodedAsset);sizes.put(id,size);
            }
            encoded[0]+=len;
            a.remove("assetId");
            if(image){a.remove("mime");a.remove("size");a.put("src","data:"+mime+";base64,"+encodedAsset);}
            else a.put("data",encodedAsset);
        }
        if(n.has("content")){
            JSONArray a=n.getJSONArray("content");
            for(int i=0;i<a.length();i++)inline(a.getJSONObject(i),rd,expected,refs,data,sizes,encoded,auto);
        }
    }

    static JSONObject push(JSONObject cfg,JSONObject request,boolean probe)throws Exception{return MobileSyncWrite.push(cfg,request,probe);}
    static void checkWritable(JSONObject cfg)throws Exception{MobileSyncWrite.checkWritable(cfg);}

    static JSONObject run(JSONObject q)throws Exception{return receive(q,null);}
    static JSONObject runAuto(JSONObject q,JSONObject known)throws Exception{
        if(known==null||known.length()>2000)throw fail("本机同步基线不完整，已停止。");
        return receive(q,known);
    }
    private static JSONObject receive(JSONObject q,JSONObject known)throws Exception{
        try {
            Reader rd=new Reader(q);
            byte[] manifest=rd.get("manifest.json",MANIFEST);
            String stamp=sha(manifest);
            JSONObject m=parse(manifest);
            only(m," kind version vaultId generation folders notes ");
            require("inkstone-delta".equals(str(m,"kind",50))&&integer(m,"version",0)==2);
            long gen=integer(m,"generation",0);require(gen>0);
            String vault=str(m,"vaultId",80);require(id(vault));
            String expected=q.optString("vaultId").trim();
            if(!expected.isEmpty()&&!vault.equals(expected))throw fail("库编号不匹配。没有读取笔记正文。");
            if(!m.isNull("folders"))validateFolders(m.getJSONArray("folders"));
            JSONObject entries=m.getJSONObject("notes");require(entries.length()<=50000);
            ArrayList<String> live=new ArrayList<>();
            Iterator<String> k=entries.keys();int tombstones=0;
            while(k.hasNext()){
                String id=k.next();require(id(id));JSONObject e=entries.getJSONObject(id);
                only(e," hash assets deleted created updated revision ");
                Object d=e.opt("deleted");require(d==null||d instanceof Boolean);
                Set<String> a=assets(e);long c=integer(e,"created",0),u=integer(e,"updated",0),r=integer(e,"revision",0);
                if(Boolean.TRUE.equals(d)){require(!e.has("hash")&&a.isEmpty()&&c==0&&u==0&&r==0);tombstones++;}
                else {require(hash(str(e,"hash",64)));live.add(id);}
            }
            JSONObject result=new JSONObject().put("vaultId",vault).put("generation",gen).put("total",live.size()).put("deleted",tombstones).put("stamp",stamp);
            JSONObject allHashes=null;
            if(known!=null){
                if(live.size()>2000)throw fail("远端库超过 2,000 篇，暂不支持自动拉取，可按需读取副本。");
                if(!q.optString("autoExpectedStamp").isEmpty()&&!stamp.equals(q.optString("autoExpectedStamp")))
                    throw fail("远端版本在分批期间更新，已暂停；请重新检查。");
                allHashes=new JSONObject();
                ArrayList<String> changed=new ArrayList<>();
                for(String id:live){
                    String h=entries.getJSONObject(id).getString("hash");
                    allHashes.put(id,h);
                    if(!h.equals(known.optString(id)))changed.add(id);
                }
                Iterator<String> previous=known.keys();
                while(previous.hasNext()){
                    String id=previous.next();require(id(id)&&hash(str(known,id,64)));
                    if(!allHashes.has(id))throw fail("检测到远端删除或缺失，已暂停自动拉取。手机原文未删。");
                }
                if(changed.isEmpty())return result.put("hashes",allHashes).put("notes",new JSONArray()).put("more",false);
                Map<String,Long> updates=new HashMap<>();
                for(String id:changed)updates.put(id,integer(entries.getJSONObject(id),"updated",0));
                changed.sort(Comparator.<String>comparingLong(updates::get).reversed().thenComparing(Comparator.naturalOrder()));
                // Keep one large original from starving smaller following notes or crossing the native bridge budget.
                int count=q.optBoolean("onePerBatch")?1:Math.min(5,changed.size());
                JSONObject applied=new JSONObject();
                Iterator<String> ids=known.keys();
                while(ids.hasNext()){
                    String id=ids.next();applied.put(id,known.getString(id));
                }
                for(String id:changed.subList(0,count))applied.put(id,allHashes.getString(id));
                result.put("hashes",applied).put("more",count<changed.size());
                live=new ArrayList<>(changed.subList(0,count));
            }else if(!q.optBoolean("pull")||live.isEmpty())return result;
            if(!q.optString("stamp").isEmpty()&&!stamp.equals(q.optString("stamp")))
                throw fail("远端版本在翻页前改变了。请从第一批重新拉取。");
            int offset=known==null?q.optInt("offset"):0,limit=known==null?q.optInt("limit",5):BATCH;
            if(offset<0||offset>=live.size()||limit<1||limit>BATCH)throw fail("这批笔记不在当前版本中。请从第一批重试。");
            Collections.sort(live);
            JSONArray notes=new JSONArray();
            int contents=0;int[] encoded={0};
            Map<String,String> assetData=new HashMap<>();Map<String,Long> sizes=new HashMap<>();
            for(int i=offset;i<Math.min(live.size(),offset+limit);i++){
                String id=live.get(i);JSONObject e=entries.getJSONObject(id);String h=e.getString("hash");
                byte[] raw=rd.get("note-"+h+".json",BODY);contents+=raw.length;
                if(contents>650_000)throw fail("本批正文超过手机预览上限。请减少每批数量。");
                require(sha(raw).equals(h));
                JSONObject n=parse(raw);
                only(n," id title folder doc tags star schemaVersion ");
                require(id.equals(str(n,"id",80))&&str(n,"title",2048).length()<=140&&str(n,"folder",1024).length()<=100&&
                    n.get("star") instanceof Boolean&&integer(n,"schemaVersion",0)>=1&&integer(n,"schemaVersion",0)<=2);
                JSONArray tags=n.optJSONArray("tags");
                if(tags==null){require(n.isNull("tags"));n.put("tags",new JSONArray());}
                else{require(tags.length()<=20);for(int j=0;j<tags.length();j++){Object v=tags.get(j);require(v instanceof String&&((String)v).length()<=30);}}
                JSONObject doc=n.getJSONObject("doc");require("doc".equals(str(doc,"type",10)));
                Set<String> a=assets(e),refs=new TreeSet<>();
                inline(doc,rd,a,refs,assetData,sizes,encoded,known!=null);require(a.equals(refs));
                n.put("created",integer(e,"created",0)).put("updated",integer(e,"updated",0));notes.put(n);
            }
            if(!stamp.equals(sha(rd.get("manifest.json",MANIFEST))))
                throw fail("远端版本在读取时改变了。已丢弃本次预览，请重试。");
            return result.put("offset",offset).put("next",offset+notes.length()).put("notes",notes);
        } catch(SafeError e) {throw e;
        } catch(IOException e) {
            throw fail("无法读取远端。请检查 HTTPS 地址、网络和服务权限。");
        } catch(Exception ignored){throw fail(BAD);}
    }
}

