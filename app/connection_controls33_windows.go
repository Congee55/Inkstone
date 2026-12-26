//go:build windows

// SPDX-License-Identifier: GPL-3.0-only
package main
import ("os";"time"; u "inkstone/syncadapters/client")
func control33(op string)bool{return op=="persistent-detach33"||op=="persistent-erase33"||op=="persistent-resume-on33"||op=="persistent-resume-off33"}
func displayUser33(provider,user string)string{if provider=="webdav"||provider=="sftp"{return user};return ""}
func(s *winResumeStore)noResume33(local string)bool{_,e:=readChecked(s.name(local)+".manual33",128);return !os.IsNotExist(e)}
func(s *winResumeStore)resumePref33(local string,on bool)error{
 p:=s.name(local)+".manual33";if !on{return saveAtomic(p,[]byte("manual-only/v1"))}
 if e:=guardFile(p,true);e!=nil&&!os.IsNotExist(e){return e};e:=os.Remove(p);if os.IsNotExist(e){return nil};return e
}
func(s *winResumeStore)controlLocked33(q *u.Request)(u.Reply,bool,bool){
 fail:=func()(u.Reply,bool,bool){return u.Reply{Error:"连接范围或本机保存状态已变化，请重新核对；未确认完成。"},true,false}
 if !q.Confirm||q.Vault==""||q.Provider==""||q.Endpoint==""||q.ResumeHandle!=""||q.DraftHandle!=""||q.Target!=nil||q.Password!=""||q.Token!=""||q.Key!=""||q.SFTPKey!=""||q.Certificate!=""||q.User!=""{return fail()}
 same:=func(v,p,e,px,r string)bool{return v==q.Vault&&p==q.Provider&&e==q.Endpoint&&px==q.Prefix&&r==q.Region}
 cfg,e:=s.load(q.Local);has:=e==nil;if e!=nil&&!os.IsNotExist(e){return fail()}
 if has&&!same(cfg.Vault,cfg.Provider,cfg.Endpoint,cfg.Prefix,cfg.Region){return fail()}
 if q.Op=="persistent-resume-on33"||q.Op=="persistent-resume-off33"{
  on:=q.Op=="persistent-resume-on33";if !has||s.resumePref33(q.Local,on)!=nil{return fail()};return u.Reply{Enabled:true,ResumeOnOpen:on},true,false
 }
 info,_:=s.draftLocked33(&u.Request{Op:"draft-info",Local:q.Local}); if info.Error!=""{return fail()}
 matched:=info.Enabled&&same(info.Config["Vault"],info.Config["Provider"],info.Config["Endpoint"],info.Config["Prefix"],info.Config["Region"])
 // A locator is not an account identity: destructive removal requires the same
 // opaque handle retained by the verified foreground connection. Never guess.
 if q.Op=="persistent-erase33"&&matched&&(q.ControlDraft33==""||q.ControlDraft33!=info.Config["DraftHandle"]){
  // A reopened session has a fresh resume handle. Verify both sealed profiles
  // inside the native process, never returning their secrets to the renderer.
  if !has || q.ControlDraft33!="" {return fail()}
  cmp:=u.Request{Op:"join",Local:cfg.Local,Vault:cfg.Vault,Provider:cfg.Provider,Endpoint:cfg.Endpoint,Prefix:cfg.Prefix,Region:cfg.Region,DraftHandle:info.Config["DraftHandle"]}
  _,handled:=s.draftLocked33(&cmp)
  if handled||cmp.User!=cfg.User||cmp.Password!=cfg.Password||cmp.Token!=cfg.Token||cmp.Key!=cfg.Key||cmp.Certificate!=cfg.Certificate||cmp.SFTPKey!=cfg.SFTPKey{return fail()}
 }
 if q.Op=="persistent-detach33"&&has&&draft29Allowed(cfg.Provider) &&!matched {
  // Never overwrite a different remembered account or location.
  if info.Enabled{return fail()}
  dr:=u.Request{Op:"draft-save",Local:cfg.Local,Vault:cfg.Vault,Provider:cfg.Provider,Endpoint:cfg.Endpoint,Prefix:cfg.Prefix,Region:cfg.Region,User:cfg.User,Password:cfg.Password,Key:cfg.Key,Token:cfg.Token,Certificate:cfg.Certificate,SFTPKey:cfg.SFTPKey,Confirm:true}
  out,_:=s.draftLocked33(&dr);if !out.Enabled||out.Error!=""{return fail()}
 }
 if q.Op=="persistent-erase33"&&matched{out,_:=s.draftLocked33(&u.Request{Op:"draft-forget",Local:q.Local,Confirm:true});if !out.Stopped{return fail()}}
 if has{p:=s.name(q.Local);if err:=guardFile(p,true);err!=nil{return fail()};if os.Remove(p)!=nil{return fail()}}
 if s.hold(q.Local,false)!=nil||s.resumePref33(q.Local,true)!=nil{return fail()}
 s.handle="";s.local="";s.verifiedUntil=time.Time{}
 return u.Reply{Stopped:true},true,false
}