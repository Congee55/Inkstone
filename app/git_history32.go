// SPDX-License-Identifier: GPL-3.0-only
package main

import (
 "bytes"
 "context"
 "encoding/hex"
 "encoding/json"
 "fmt"
 "strings"
)

type history32Line struct { ID string `json:"id"`; Kind string `json:"kind"`; Before string `json:"before,omitempty"`; After string `json:"after,omitempty"` }
type history32Diff struct { Added int `json:"added"`; Edited int `json:"edited"`; Removed int `json:"removed"`; Folders bool `json:"folders"`; Lines []history32Line `json:"lines,omitempty"` }
type history32Version struct { id string; meta gitInkParsed; manifest deltaManifest; files map[string]string }
func (g *deltaGit) historyVersion32(id,vault string,all bool)(v history32Version,err error){
 if id=="" { return v,nil }; v.id=id;v.meta,err=g.repo.readCommit(id);if err!=nil{return v,err}
 tree,err:=g.repo.readObject(v.meta.tree,"tree",32<<20);if err!=nil{return v,err}
 v.files=map[string]string{}
 for len(tree)>0 { cut:=bytes.IndexByte(tree,0);if cut<8||len(tree)<cut+21||!bytes.HasPrefix(tree,[]byte("100644 ")){return v,errDeltaInvalid}
 name:=string(tree[7:cut]);if name==deltaName||all {v.files[name]=hex.EncodeToString(tree[cut+1:cut+21])};tree=tree[cut+21:] }
 raw,err:=g.repo.readObject(v.files[deltaName],"blob",deltaLimit);if err!=nil{return v,err}
 v.manifest,err=decodeDelta(raw);if err==nil&&v.manifest.Vault!=vault{err=errDeltaInvalid};return v,err
}
func sum32(a,b deltaManifest) (res history32Diff){
 for k,v:=range b.Notes{old,ok:=a.Notes[k];if v.Deleted {if ok&&!old.Deleted{res.Removed++}}else if !ok||old.Deleted{res.Added++}else if !old.same(v){res.Edited++}}
 for k,v:=range a.Notes{if _,ok:=b.Notes[k]; !ok&&!v.Deleted{res.Removed++}}
 res.Folders=strings.Join(a.Folders,"\x00")!=strings.Join(b.Folders,"\x00")
 return
}
func history32Clip(s string,limit int)string{r:=[]rune(s);if len(r)>limit{return string(r[:limit])+"…"};return s}
func (g *deltaGit) describe32(v history32Version,id string, budget *int)(string,error){
 n,ok:=v.manifest.Notes[id];if !ok||n.Deleted{return "",nil}
 fallback:="内容 "+n.Hash[:10];oid:=v.files[deltaFile(n.Hash)];if oid==""{return "",errDeltaInvalid}
 if *budget<=0{return fallback,nil}
 // A bounded excerpt is only a view. Large bodies are identified by digest;
 // never substitute truncated content into the restore operation.
 data,e:=g.repo.readObject(oid,"blob",deltaNoteLimit);if e!=nil{return "",e};*budget-=len(data)
 if syncSHA256(data)!=n.Hash{return "",errDeltaInvalid};if len(data)>2<<20{return fallback,nil}
 var body deltaBody;if e=json.Unmarshal(data,&body);e!=nil||body.ID!=id{return "",errDeltaInvalid}
 var b strings.Builder;var walk func(map[string]any);walk=func(x map[string]any){if b.Len()>360{return};if s,ok:=x["text"].(string);ok{b.WriteString(history32Clip(s,120))};a,_:=x["content"].([]any);for _,c:=range a{if q,ok:=c.(map[string]any);ok{walk(q)}};if x["type"]=="paragraph"{b.WriteByte(' ')}}
 walk(body.Doc);return fmt.Sprintf("%s · %s\n%s\n%s",history32Clip(body.Title,100),history32Clip(body.Folder,80),history32Clip(strings.TrimSpace(b.String()),150),fallback),nil
}
func(g *deltaGit) history32(ctx context.Context,vault,requested string)([]inkSyncCommit,error){
 out:=make([]inkSyncCommit,0,50);curr:=g.head;if requested!=""&&requested!=curr{return nil,errDeltaInvalid}
 detail:=requested!="";v,e:=g.historyVersion32(curr,vault,detail);if e!=nil{return nil,e}
 for v.id!=""&&len(out)<50{
  if e:=ctx.Err();e!=nil{return nil,e}
  prev,e:=g.historyVersion32(v.meta.parent,vault,detail);if e!=nil{return nil,e}
  d:=sum32(prev.manifest,v.manifest);m:=v.meta.meta;m.History32=&d
  if detail{
   ids:=map[string]bool{};for k:=range prev.manifest.Notes{ids[k]=true};for k:=range v.manifest.Notes{ids[k]=true};budget:=4<<20
   for _,id:=range deltaKeys(ids){if len(d.Lines)>=25{break};if e:=ctx.Err();e!=nil{return nil,e}
    old,ok:=prev.manifest.Notes[id];now,nk:=v.manifest.Notes[id];o:=ok&&!old.Deleted;n:=nk&&!now.Deleted;if (!o&&!n)||(o&&n&&old.same(now)){continue}
    kind:="修改";if !o{kind="新增"}else if !n{kind="删除"};l:=history32Line{ID:id,Kind:kind}
    l.Before,e=g.describe32(prev,id,&budget);if e!=nil{return nil,e};l.After,e=g.describe32(v,id,&budget);if e!=nil{return nil,e};d.Lines=append(d.Lines,l)}
   return append(out,m),nil
  }
  out=append(out,m);v=prev
 };return out,nil
}
