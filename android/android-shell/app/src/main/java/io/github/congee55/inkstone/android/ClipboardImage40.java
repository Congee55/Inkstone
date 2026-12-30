package io.github.congee55.inkstone.android;

import android.content.*;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.*;
import android.provider.OpenableColumns;
import android.util.Base64;
import java.io.*;
import java.util.UUID;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;

/** Read-only, single-image, temporary clipboard grant. No disk file, path, vault name or persisted grant. */
public final class ClipboardImage40 extends ContentProvider {
    private static final int LIMIT = 12 * 1024 * 1024;
    private static final long TTL = 15 * 60 * 1000L;
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static Uri current;
    private static byte[] data;
    private static long expires;
    private static final Runnable CLEAR = () -> { synchronized(ClipboardImage40.class) { data=null; current=null; } };
    static boolean copy(MainActivity host,String encoded) throws Exception {
        if(encoded.length()>4*((LIMIT+2)/3)) throw new IOException();
        byte[] raw=Base64.decode(encoded,Base64.NO_WRAP);
        if(raw.length<33||raw.length>LIMIT)throw new IOException();
        BitmapFactory.Options o=new BitmapFactory.Options();o.inJustDecodeBounds=true;
        BitmapFactory.decodeByteArray(raw,0,raw.length,o);
        if(!"image/png".equals(o.outMimeType)||o.outWidth<1||o.outHeight<1||(long)o.outWidth*o.outHeight>16L*1024*1024)throw new IOException();
        FutureTask<Boolean> commit=new FutureTask<>(()->{
          if(!host.hasWindowFocus()||host.isFinishing()||host.isDestroyed())throw new IOException();
          Uri u=new Uri.Builder().scheme("content").authority(host.getPackageName()+".clipboard.image").appendPath(UUID.randomUUID().toString()).build();
          android.content.ClipboardManager cm=host.getSystemService(android.content.ClipboardManager.class);
          ClipData clip=new ClipData("图片",new String[]{"image/png"},new ClipData.Item(u));
          PersistableBundle extras=new PersistableBundle();extras.putBoolean("android.content.extra.IS_SENSITIVE",true);clip.getDescription().setExtras(extras);
          synchronized(ClipboardImage40.class){
            Uri old=current;byte[] prev=data;long until=expires;current=u;data=raw;expires=SystemClock.elapsedRealtime()+TTL;
            try{cm.setPrimaryClip(clip);}catch(RuntimeException ex){current=old;data=prev;expires=until;throw ex;}
            MAIN.removeCallbacks(CLEAR);MAIN.postDelayed(CLEAR,TTL);
          }
          return true;
        });host.runOnUiThread(commit);return commit.get(5,TimeUnit.SECONDS);
    }
    static String pasteOwn(MainActivity host) {
        if(!host.hasWindowFocus())return "";
        android.content.ClipboardManager cm=host.getSystemService(android.content.ClipboardManager.class);
        ClipDescription d=cm.getPrimaryClipDescription();if(d==null||!d.hasMimeType("image/png"))return "";
        ClipData c=cm.getPrimaryClip();if(c==null||c.getItemCount()!=1)return "";
        synchronized(ClipboardImage40.class){Uri u=c.getItemAt(0).getUri();return valid(u)?Base64.encodeToString(data,Base64.NO_WRAP):"";}
    }
    private static synchronized boolean valid(Uri u){return data!=null&&current!=null&&current.equals(u)&&SystemClock.elapsedRealtime()<expires;}
    @Override public boolean onCreate(){return true;}
    @Override public String getType(Uri uri){return valid(uri)?"image/png":null;}
    @Override public ParcelFileDescriptor openFile(Uri uri,String mode) throws FileNotFoundException{
        byte[] buf;synchronized(ClipboardImage40.class){if(!"r".equals(mode)||!valid(uri))throw new FileNotFoundException();buf=data;}
        return openPipeHelper(uri,"image/png",null,buf,(fd,u,t,opts,bytes)->{try(OutputStream os=new ParcelFileDescriptor.AutoCloseOutputStream(fd)){os.write(bytes);}catch(IOException ignored){}});
    }
    @Override public Cursor query(Uri u,String[] projection,String selection,String[] args,String sort){
        if(!valid(u))return null;String[] fields=projection==null?new String[]{OpenableColumns.DISPLAY_NAME,OpenableColumns.SIZE}:projection;
        MatrixCursor result=new MatrixCursor(fields);MatrixCursor.RowBuilder row=result.newRow();
        synchronized(ClipboardImage40.class){for(String k:fields)row.add(OpenableColumns.DISPLAY_NAME.equals(k)?"图片.png":OpenableColumns.SIZE.equals(k)&&valid(u)?data.length:null);}
        return result;
    }
    @Override public Uri insert(Uri u,ContentValues v){throw new UnsupportedOperationException();}
    @Override public int update(Uri u,ContentValues v,String s,String[] a){throw new UnsupportedOperationException();}
    @Override public int delete(Uri u,String s,String[] a){throw new UnsupportedOperationException();}
}
