// SPDX-License-Identifier: GPL-3.0-only
package io.github.congee55.inkstone.android;
import android.content.ContentResolver;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.provider.DocumentsContract.Document;
import android.util.Base64;
import java.io.*;
import java.util.*;
import org.json.*;

// Session-scoped, read-only access to an explicitly selected document tree.
final class SyncTree {
    private final Uri tree;
    private final ContentResolver resolver;
    private final String root;
    private final Map<String,String> dirs;
    private final Map<String,Map<String,String>> indexes=new HashMap<>();
    SyncTree(ContentResolver resolver,Uri uri) throws Exception {
        if(uri==null||!"content".equals(uri.getScheme())||!DocumentsContract.isTreeUri(uri))throw new IOException();
        this.resolver=resolver;tree=uri;root=DocumentsContract.getTreeDocumentId(uri);
        dirs=children(root,true);
    }
    private Map<String,String> children(String id,boolean folders)throws IOException{
        Map<String,String> found=new HashMap<>();
        String[] fields={Document.COLUMN_DOCUMENT_ID,Document.COLUMN_DISPLAY_NAME,Document.COLUMN_MIME_TYPE};
        try(Cursor c=resolver.query(DocumentsContract.buildChildDocumentsUriUsingTree(tree,id),fields,null,null,null)){
            if(c==null||c.getCount()>100000||c.getExtras().getBoolean(DocumentsContract.EXTRA_LOADING,false))throw new IOException();
            while(c.moveToNext()){
                String name=c.getString(1),child=c.getString(0);
                if(name==null||child==null||name.contains("/")||name.contains("\\"))throw new IOException();
                if(folders!=Document.MIME_TYPE_DIR.equals(c.getString(2)))continue;
                if(found.put(name,child)!=null)throw new IOException("目录包含重名条目。");
            }
        }
        return found;
    }
    // A directory's create-document flag is not a conditional-write or exclusive-create contract.
    // Do not write scratch data to an arbitrary chosen document tree merely to detect its shape.
    JSONObject capability()throws Exception{
        Uri doc=DocumentsContract.buildDocumentUriUsingTree(tree,root);String[] fields={Document.COLUMN_DOCUMENT_ID,Document.COLUMN_MIME_TYPE,Document.COLUMN_FLAGS};
        try(Cursor c=resolver.query(doc,fields,null,null,null)){
            if(c==null||!c.moveToFirst()||!root.equals(c.getString(0))||!Document.MIME_TYPE_DIR.equals(c.getString(1))||c.getExtras().getBoolean(DocumentsContract.EXTRA_LOADING,false))throw new IOException("尚不能读取所选目录。");
            return new JSONObject().put("CanRead",true).put("CanCreateFiles",(c.getInt(2)&Document.FLAG_DIR_SUPPORTS_CREATE)!=0).put("ConditionalWrite",false);
        }
    }
    JSONObject handle(String key)throws Exception{
        if(!key.matches("devices/([0-9a-f-]{36}[.]json)?|objects/[a-f0-9]{64}|meta/vault[.]json"))throw new IOException();
        String dir=key.substring(0,key.indexOf('/')),name=key.substring(key.indexOf('/')+1);
        JSONObject missing=new JSONObject().put("Missing",true);
        String parent=dirs.get(dir);
        if(parent==null)return missing;
        if(!indexes.containsKey(dir))indexes.put(dir,children(parent,false));
        Map<String,String> files=indexes.get(dir);
        if(name.isEmpty()){
            JSONArray keys=new JSONArray();
            for(String entry:files.keySet()){
                if(!entry.matches("[0-9a-f-]{36}[.]json"))throw new IOException();
                keys.put("devices/"+entry);
            }
            return new JSONObject().put("Keys",keys);
        }
        if(!files.containsKey(name))return missing;
        Uri doc=DocumentsContract.buildDocumentUriUsingTree(tree,files.get(name));
        try(InputStream in=resolver.openInputStream(doc)){
            if(in==null)throw new IOException();
            byte[] block=new byte[65536];ByteArrayOutputStream out=new ByteArrayOutputStream();
            for(int n;(n=in.read(block))!=-1;){
                if(out.size()+n>(9<<20))throw new IOException("文档超出预览限制。");
                out.write(block,0,n);
            }
            return new JSONObject().put("Data",Base64.encodeToString(out.toByteArray(),Base64.NO_WRAP));
        }
    }
}