// SPDX-License-Identifier: GPL-3.0-only
package io.github.congee55.inkstone.android;

import java.io.IOException;
import java.util.*;
import org.json.*;

import static io.github.congee55.inkstone.android.MobileSyncV4.*;

/** Inkstone v2 conditional object publisher. No remote deletion or unconditioned overwrite. */
final class MobileSyncWrite {
    private static final int MAX_ORIGINALS = 8 << 20, MAX_WRITES = 5, MAX_LIVE = 2000;
    private static final String HEAD = "manifest.json", CONDITIONS = "conditions.json";
    private static final byte[] PROOF_A = utf("{\"kind\":\"inkstone-delta-precondition\",\"version\":2}");
    private static final byte[] PROOF_B = utf("{\"kind\":\"inkstone-delta-precondition\",\"version\":2,\"probe\":true}");

    private MobileSyncWrite() {}

    static boolean strong(String s) {
        return s!=null && s.length()>=3 && s.length()<=256 && s.matches("\"[!#-~]+\"");
    }

    private static SafeError conflict(String what) { return fail("同步冲突："+what+"，未覆盖任何笔记。"); }
    private static SafeError unconfirmed() { return fail("同步待确认：尚未读回提交结果。手机保留待传修改，稍后重试。"); }

    static void checkWritable(JSONObject cfg)throws Exception {
        Reader r=new Reader(cfg,true);
        Head h = new Head(r,cfg.optString("vaultId"));
        if(!strong(h.read.tag))throw fail("同步目标没有提供防覆盖所需的强 ETag，不能开启双向同步。");
        probe(r);
    }

    private static void probe(Reader r)throws Exception {
        ObjectRead found=r.read(CONDITIONS,4096,true);
        if(found.bytes==null) {
            r.put(CONDITIONS,PROOF_A,"");
            found=r.read(CONDITIONS,4096,false);
        }
        if(!strong(found.tag)||!Arrays.equals(found.bytes,PROOF_A)&&!Arrays.equals(found.bytes,PROOF_B))
            throw fail("同步目标未返回有效的条件写入探针，不会上传笔记。");
        byte[] different=Arrays.equals(found.bytes,PROOF_A)?PROOF_B:PROOF_A;
        for(String wrong:new String[]{"","\"never-inkstone-"+UUID.randomUUID()+"\""}) {
            if(r.put(CONDITIONS,different,wrong)!=412)
                throw fail("同步服务不支持防覆盖的条件写入，不会上传笔记。");
        }
        ObjectRead after=r.read(CONDITIONS,4096,false);
        if(!found.tag.equals(after.tag)||!Arrays.equals(found.bytes,after.bytes))
            throw fail("同步服务未能稳定执行条件写入，不会上传笔记。");
    }

    static JSONObject push(JSONObject cfg,JSONObject request,boolean checkConditions)throws Exception {
        JSONObject known=request.getJSONObject("known");
        JSONArray input=request.getJSONArray("notes");
        String expected=str(request,"expectedStamp",64);
        long expectedGeneration=integer(request,"expectedGeneration",0);
        require(expectedGeneration>0&&expectedGeneration<JS_MAX);
        require(hash(expected)&&known.length()<=MAX_LIVE&&input.length()>0&&input.length()<=MAX_WRITES);
        TreeMap<String,String> baseline=new TreeMap<>();
        for(Iterator<String> it=known.keys();it.hasNext();) {
            String id=it.next(), hash=str(known,id,64);
            require(id(id)&&hash(hash));baseline.put(id,hash);
        }
        TreeMap<String,MobileSyncProjection.Note> notes=new TreeMap<>();
        TreeMap<String,byte[]> originals=new TreeMap<>();
        int originalBytes=0;
        for(int i=0;i<input.length();i++){
            MobileSyncProjection.Note n;
            try{n=MobileSyncProjection.project(input.getJSONObject(i));}
            catch(SafeError e){throw fail("同步未提交："+e.getMessage());}
            catch(Exception e){throw fail("同步未提交：待同步笔记格式不受支持。");}
            require(notes.put(n.id,n)==null);
            for(Map.Entry<String,byte[]> a:n.assets.entrySet()){
                byte[] prior=originals.putIfAbsent(a.getKey(),a.getValue());
                if(prior!=null)require(Arrays.equals(prior,a.getValue()));
                else originalBytes+=a.getValue().length;
                if(originalBytes>MAX_ORIGINALS)throw fail("同步未提交：本批原件超过 8 MiB。请分批同步。");
            }
        }
        Reader r=new Reader(cfg,true);
        Head old=new Head(r,cfg.optString("vaultId"));
        if(!strong(old.read.tag))throw fail("同步目标未返回强 ETag，不能安全写入。");
        // Recognize a previous committed request whose reply was lost, without rewriting the head.
        TreeMap<String,String> desiredHashes=new TreeMap<>(baseline);
        for(MobileSyncProjection.Note n:notes.values())desiredHashes.put(n.id,n.hash);
        long generation=integer(old.manifest,"generation",0);
        if(old.live.equals(desiredHashes)&&((generation==expectedGeneration&&old.stamp.equals(expected))
                ||generation==expectedGeneration+1&&!baseline.equals(desiredHashes))){
            verifyPublished(r,old,notes,originals);
            return result(old,notes);
        }
        if(generation!=expectedGeneration||!old.stamp.equals(expected)||!old.live.equals(baseline))throw conflict("发布前远端版本已变化");
        require(generation<JS_MAX&&desiredHashes.size()<=MAX_LIVE);
        JSONObject entries=old.manifest.getJSONObject("notes");
        JSONArray folders=old.manifest.optJSONArray("folders");
        Set<String> seenFolders=new HashSet<>();
        if(folders!=null)for(int i=0;i<folders.length();i++)seenFolders.add(folders.getString(i));
        for(MobileSyncProjection.Note n:notes.values()){
            JSONObject oldEntry=entries.optJSONObject(n.id);
            if(oldEntry!=null&&oldEntry.optBoolean("deleted"))throw conflict("远端已删除待同步的笔记");
            if(oldEntry!=null&&n.hash.equals(oldEntry.optString("hash")))continue;
            long prior=oldEntry==null?0:integer(oldEntry,"revision",0);
            require(prior<JS_MAX);
            JSONObject row=new JSONObject().put("hash",n.hash).put("created",n.created)
                .put("updated",n.updated).put("revision",Math.max(prior+1,n.revision));
            if(!n.assets.isEmpty())row.put("assets",new JSONArray(new TreeSet<>(n.assets.keySet())));
            entries.put(n.id,row);
            if(!n.folder.isEmpty()&&seenFolders.add(n.folder)){
                if(folders==null){folders=new JSONArray();old.manifest.put("folders",folders);}
                folders.put(n.folder);
            }
        }
        if(folders!=null)validateFolders(folders);
        old.manifest.put("generation",generation+1);
        byte[] publish=canonical(old.manifest);require(publish.length<=MANIFEST);
        if(checkConditions)probe(r);
        for(Map.Entry<String,byte[]> a:originals.entrySet())putVerified(r,"asset-"+a.getKey(),a.getValue());
        for(MobileSyncProjection.Note n:notes.values())putVerified(r,"note-"+n.hash+".json",n.body);
        try{
            if(r.put(HEAD,publish,old.read.tag)==412)throw conflict("提交时另一台设备已更新远端");
        }catch(SafeError e){
            if(e.getMessage().startsWith("同步冲突："))throw e;
            return reconcile(new Reader(cfg,true),cfg,old.read.tag,publish,notes,originals);
        }catch(IOException e){return reconcile(new Reader(cfg,true),cfg,old.read.tag,publish,notes,originals);}
        return reconcile(new Reader(cfg,true),cfg,old.read.tag,publish,notes,originals);
    }

    private static JSONObject reconcile(Reader r,JSONObject cfg,String oldTag,byte[] expected,TreeMap<String,MobileSyncProjection.Note> notes,TreeMap<String,byte[]> originals)throws Exception{
        Head result;
        try{result=new Head(r,cfg.optString("vaultId"));}
        catch(Exception e){throw unconfirmed();}
        if(!strong(result.read.tag)||oldTag.equals(result.read.tag)||!Arrays.equals(result.read.bytes,expected))throw unconfirmed();
        try{verifyPublished(r,result,notes,originals);}
        catch(Exception e){throw unconfirmed();}
        return result(result,notes);
    }

    private static void verifyPublished(Reader r,Head head,TreeMap<String,MobileSyncProjection.Note> notes,TreeMap<String,byte[]> originals)throws Exception {
        JSONObject all=head.manifest.getJSONObject("notes");
        for(MobileSyncProjection.Note n:notes.values()){
            JSONObject row=all.getJSONObject(n.id);
            require(n.hash.equals(row.optString("hash"))&&assets(row).equals(n.assets.keySet()));
            require(Arrays.equals(n.body,r.get("note-"+n.hash+".json",n.body.length)));
        }
        for(Map.Entry<String,byte[]> a:originals.entrySet())
            require(Arrays.equals(a.getValue(),r.get("asset-"+a.getKey(),a.getValue().length)));
        // Nobody may advance the manifest while its confirmation is being read.
        ObjectRead confirm=r.read(HEAD,MANIFEST,false);
        if(!head.read.tag.equals(confirm.tag)||!Arrays.equals(head.read.bytes,confirm.bytes))
            throw unconfirmed();
    }

    private static void putVerified(Reader r,String name,byte[] bytes)throws Exception{
        // PUT is create-only. A 412 merely means 'present', not that its bytes match.
        r.put(name,bytes,"");
        ObjectRead got=r.read(name,bytes.length,false);
        if(!Arrays.equals(bytes,got.bytes))throw fail("远端原件核验失败，未提交同步清单。");
    }

    private static JSONObject result(Head h,TreeMap<String,MobileSyncProjection.Note> notes)throws Exception{
        JSONObject revisions=new JSONObject();
        for(MobileSyncProjection.Note n:notes.values())revisions.put(n.id,n.revision);
        return new JSONObject().put("vaultId",h.manifest.getString("vaultId")).put("stamp",h.stamp)
            .put("generation",h.manifest.getLong("generation")).put("hashes",new JSONObject(h.live)).put("revisions",revisions);
    }

    private static final class Head {
        final ObjectRead read;
        final String stamp;
        final JSONObject manifest;
        final TreeMap<String,String> live=new TreeMap<>();
        Head(Reader r,String expectedVault)throws Exception{
            read=r.read(HEAD,MANIFEST,false);stamp=sha(read.bytes);manifest=parse(read.bytes);
            only(manifest," kind version vaultId generation folders notes ");
            String id=str(manifest,"vaultId",80);
            require(id(id)&&id.equals(expectedVault)&&"inkstone-delta".equals(str(manifest,"kind",30))&&integer(manifest,"version",0)==2&&integer(manifest,"generation",0)>0);
            JSONObject entries=manifest.getJSONObject("notes");require(entries.length()<=50000);
            if(!manifest.isNull("folders"))validateFolders(manifest.getJSONArray("folders"));
            for(Iterator<String> it=entries.keys();it.hasNext();){
                String k=it.next();require(id(k));JSONObject row=entries.getJSONObject(k);
                only(row," hash assets deleted created updated revision ");
                Object deleted=row.opt("deleted");require(deleted==null||deleted instanceof Boolean);
                Set<String> a=assets(row);
                long created=integer(row,"created",0),updated=integer(row,"updated",0),revision=integer(row,"revision",0);
                if(Boolean.TRUE.equals(deleted))require(!row.has("hash")&&a.isEmpty()&&created==0&&updated==0&&revision==0);
                else {
                    String h=str(row,"hash",64);require(hash(h));live.put(k,h);
                }
            }
            require(live.size()<=MAX_LIVE&&Arrays.equals(read.bytes,canonical(manifest)));
        }
    }

    // The Windows Go decoder intentionally rejects semantically equal but noncanonical manifest bytes.
    static byte[] canonical(JSONObject m)throws Exception{
        StringBuilder b=new StringBuilder("{\"kind\":\"inkstone-delta\",\"version\":2,\"vaultId\":")
            .append(quote(m.getString("vaultId"))).append(",\"generation\":").append(m.getLong("generation")).append(",\"folders\":");
        JSONArray f=m.optJSONArray("folders");
        if(f==null)b.append("null");
        else{
            b.append('[');
            for(int i=0;i<f.length();i++){if(i>0)b.append(',');b.append(quote(f.getString(i)));}
            b.append(']');
        }
        b.append(",\"notes\":{");
        JSONObject rows=m.getJSONObject("notes");
        TreeSet<String> ids=new TreeSet<>();rows.keys().forEachRemaining(ids::add);
        boolean first=true;
        for(String id:ids){
            if(!first)b.append(',');first=false;b.append(quote(id)).append(":{");
            JSONObject row=rows.getJSONObject(id);
            if(row.optBoolean("deleted"))b.append("\"deleted\":true");
            else {
                b.append("\"hash\":").append(quote(row.getString("hash")));
                JSONArray a=row.optJSONArray("assets");
                if(a!=null&&a.length()>0){
                    b.append(",\"assets\":[");
                    for(int i=0;i<a.length();i++){if(i>0)b.append(',');b.append(quote(a.getString(i)));}
                    b.append(']');
                }
                for(String field:new String[]{"created","updated","revision"}){
                    long v=row.optLong(field);if(v!=0)b.append(',').append(quote(field)).append(':').append(v);
                }
            }
            b.append('}');
        }
        return utf(b.append("}}").toString());
    }
    private static String quote(String s){return MobileSyncProjection.GoJson.quote(s);}
}
