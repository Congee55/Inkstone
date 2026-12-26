// SPDX-License-Identifier: GPL-3.0-only
package io.github.congee55.inkstone.android;
import android.content.Context;import android.security.keystore.*;import android.util.AtomicFile;import java.io.*;import java.nio.charset.StandardCharsets;import java.security.KeyStore;import java.util.Arrays;import javax.crypto.*;import javax.crypto.spec.GCMParameterSpec;import org.json.JSONObject;
/** Different no-backup directory, alias and AAD from sync/AI/share credentials. Never exposed to JS. */
final class SealedPlan30 {
 static final String PURPOSE="Inkstone.IndependentBackup.FixedPlan.30",DIR="inkstone-independent-backup-plans30";static final int MAX=256<<10;
 static AtomicFile file(Context c,String local)throws Exception{String slot=SyncAutoProfile.slot(local);File dir=new File(c.getNoBackupFilesDir(),DIR);if(!dir.isDirectory()&&!dir.mkdirs())throw new IOException("不能保存本机授权");return new AtomicFile(new File(dir,slot+".sealed"));}
 static SecretKey key(boolean create)throws Exception{KeyStore ks=KeyStore.getInstance("AndroidKeyStore");ks.load(null);if(ks.containsAlias(PURPOSE))return (SecretKey)ks.getKey(PURPOSE,null);if(!create)throw new IOException("本机授权已失效");
  KeyGenerator gen=KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,"AndroidKeyStore");gen.init(new KeyGenParameterSpec.Builder(PURPOSE,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT).setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setKeySize(256).build());return gen.generateKey();}
 static byte[] aad(String l)throws Exception{return (PURPOSE+"|1|"+SyncAutoProfile.slot(l)).getBytes(StandardCharsets.UTF_8);}
 static synchronized void save(Context c,String l,JSONObject plan)throws Exception{
  byte[] raw=plan.toString().getBytes(StandardCharsets.UTF_8);if(raw.length>MAX-40)throw new IOException("连接配置过大");Cipher enc=Cipher.getInstance("AES/GCM/NoPadding");
  byte[] sealed;try{enc.init(Cipher.ENCRYPT_MODE,key(true));enc.updateAAD(aad(l));sealed=enc.doFinal(raw);}finally{Arrays.fill(raw,(byte)0);}byte[] iv=enc.getIV();if(iv.length!=12)throw new IOException("密钥不可用");
  AtomicFile f=file(c,l);FileOutputStream out=f.startWrite();try{out.write(iv);out.write(sealed);f.finishWrite(out);}catch(Throwable e){f.failWrite(out);throw e;}
 }
 static synchronized JSONObject read(Context c,String l)throws Exception{
  AtomicFile f=file(c,l);byte[] cipher;try(FileInputStream in=f.openRead();ByteArrayOutputStream out=new ByteArrayOutputStream()){byte[] b=new byte[4096];for(int n;(n=in.read(b))!=-1;){if(out.size()+n>MAX)throw new IOException("授权文件异常");out.write(b,0,n);}cipher=out.toByteArray();}catch(FileNotFoundException absent){return null;}
  if(cipher.length<28)throw new IOException("授权文件不完整");Cipher dec=Cipher.getInstance("AES/GCM/NoPadding");dec.init(Cipher.DECRYPT_MODE,key(false),new GCMParameterSpec(128,cipher,0,12));dec.updateAAD(aad(l));byte[] clear=dec.doFinal(cipher,12,cipher.length-12);
  try{JSONObject p=new JSONObject(new String(clear,StandardCharsets.UTF_8));if(p.optInt("v")!=1||!l.equals(p.getJSONObject("source").getString("Local")))throw new IOException("授权库已改变");return p;}finally{Arrays.fill(clear,(byte)0);}
 }
 static synchronized void clear(Context c,String l)throws Exception{AtomicFile f=file(c,l);f.delete();if(f.getBaseFile().exists()||new File(f.getBaseFile()+".bak").exists())throw new IOException("未能撤销此机备份授权");}
}
