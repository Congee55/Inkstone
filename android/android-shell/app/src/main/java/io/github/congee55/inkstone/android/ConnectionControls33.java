// SPDX-License-Identifier: GPL-3.0-only
package io.github.congee55.inkstone.android;
import android.content.*;import androidx.work.WorkManager;import org.json.*;import java.util.*;
final class ConnectionControls33{
 static boolean is(String op){return Arrays.asList("persistent-detach33","persistent-erase33","persistent-resume-on33","persistent-resume-off33").contains(op);}
 static boolean match(JSONObject a,JSONObject b){for(String k:ConnectionDraft29.ROUTE)if(!a.optString(k).equals(b.optString(k)))return false;return true;}
 static JSONObject change(Context c,JSONObject q,String slot,SharedPreferences prefs,WorkManager w,String work)throws Exception{
 synchronized(SyncAutoProfile.class){
 String op=q.getString("Op");if(!q.optBoolean("Confirm")||q.has("Target")||q.has("ResumeHandle")||q.has("DraftHandle")||q.optString("Endpoint").isEmpty()||q.optString("Vault").isEmpty())throw new java.io.IOException("请确认当前连接。");
 for(String k:ConnectionDraft29.PRIVATE)if(!q.optString(k).isEmpty())throw new java.io.IOException("此操作不接受凭据。");
 JSONObject p=SyncAutoProfile.read(c,slot),cfg=p==null?null:p.getJSONObject("config");if(cfg!=null&&!match(q,cfg))throw new java.io.IOException("连接范围已变化。");
 if(op.startsWith("persistent-resume-")){boolean on=op.equals("persistent-resume-on33");if(cfg==null||!p.optBoolean("resumeOnOpen")||!prefs.edit().putBoolean(slot+":noResume33",!on).commit())throw new java.io.IOException("请重新核对并授权此连接。");return new JSONObject().put("Enabled",true).put("ResumeOnOpen",on);}
 String local=q.getString("Local");JSONObject info=ConnectionDraft29.apply(c,new JSONObject().put("Local",local).put("Op","draft-info"),true);
 boolean matching=info.optBoolean("Enabled")&&match(info.getJSONObject("Config"),q);
 if(op.equals("persistent-erase33")&&matching&&(q.optString("ControlDraft33").isEmpty()||!q.optString("ControlDraft33").equals(info.getJSONObject("Config").optString("DraftHandle")))){
 if(cfg==null||!q.optString("ControlDraft33").isEmpty())throw new java.io.IOException("记住的账号已改变，请重新核对。");
 JSONObject cmp=new JSONObject().put("Op","join").put("Local",local).put("DraftHandle",info.getJSONObject("Config").getString("DraftHandle"));
 for(String k:ConnectionDraft29.ROUTE)cmp.put(k,q.optString(k));
 if(ConnectionDraft29.apply(c,cmp,true)!=null)throw new java.io.IOException("无法验证原连接。");
 for(String k:ConnectionDraft29.PRIVATE)if(!cmp.optString(k).equals(cfg.optString(k)))throw new java.io.IOException("记住的账号已改变，请重新核对。");
 }
 if(op.equals("persistent-detach33")&&cfg!=null&&ConnectionDraft29.supported(cfg.optString("Provider"))&&!matching){
 if(info.optBoolean("Enabled"))throw new java.io.IOException("此库已经保留另一份连接，请先核对。");JSONObject a=new JSONObject(cfg.toString()).put("Op","draft-save").put("Confirm",true);if(!ConnectionDraft29.apply(c,a,true).optBoolean("Enabled"))throw new java.io.IOException("未能保留本机配置。");}
 if(op.equals("persistent-erase33")&&matching){if(!ConnectionDraft29.apply(c,new JSONObject().put("Op","draft-forget").put("Local",local).put("Confirm",true),true).optBoolean("Stopped"))throw new java.io.IOException("凭据未确认清除。");}
 if(cfg!=null)SyncAutoProfile.erase(c,slot);w.cancelUniqueWork(work);w.cancelUniqueWork(work+".once");w.cancelUniqueWork(work+".saved");
 if(!prefs.edit().remove(slot+":hold").remove(slot+":noResume33").remove(slot+":attention").remove(slot+":ok").remove(slot+":published").remove(slot+":cursor").remove(slot+":writeCursor").commit())throw new java.io.IOException("断开状态尚未确认。");
 return new JSONObject().put("Stopped",true);
 }}
}