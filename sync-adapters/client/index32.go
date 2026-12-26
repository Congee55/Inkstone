// SPDX-License-Identifier: GPL-3.0-only
package client

import (
 "bytes"
 "context"
 "encoding/json"
 "errors"
 "io"
 "sort"
 "strings"
 "sync"
 "time"
 "unicode/utf8"
 c "inkstone/synccore"
)

// Presentation sidecars are optional. Never apply note text, perform a write,
// choose a conflict winner or authorize a grant based on this directory.
type IndexRow32 struct { Item,Rev,NoteID,Title,Folder string }
type indexPage32 struct { V int; Vault,Device string; Rows map[string]IndexRow32 }
const indexCap32=2<<20
func indexKey32(d string) string {return "catalog32/"+d+".json"}
func fetchIndex32(ctx context.Context,b c.Backend,v,d string)(indexPage32,string,error){
 var page indexPage32
 rd,st,err:=b.Get(ctx,indexKey32(d));if err!=nil{return page,"",err};defer rd.Close()
 if st.Size>indexCap32{return page,"",c.ErrIntegrity}
 data,err:=io.ReadAll(io.LimitReader(rd,indexCap32+1));if err!=nil{return page,"",err}
 if len(data)>indexCap32||json.Unmarshal(data,&page)!=nil||page.V!=1||page.Vault!=v||page.Device!=d||page.Rows==nil||len(page.Rows)>10000{return indexPage32{},"",c.ErrIntegrity}
 return page,st.Validator,nil
}
func safeIndex32(x IndexRow32)bool{
 return hintID.MatchString(x.Item)&&hintRev.MatchString(x.Rev)&&idRE.MatchString(x.NoteID)&&len(x.Title)<=1024&&len(x.Folder)<=400&&utf8.ValidString(x.Title+x.Folder)&&!strings.ContainsAny(x.Title+x.Folder,"\x00\r\n")
}
func saveIndex32(ctx context.Context,b c.Backend,v,d string,q Request,rev string){
 if (q.Kind!=""&&q.Kind!="note")||!hintID.MatchString(q.Item)||!hintID.MatchString(d){return}
 ctx,stop:=context.WithTimeout(ctx,1100*time.Millisecond);defer stop()
 var n struct{ID,Title,Folder string}
 if !q.Delete && (q.Body==nil||json.Unmarshal(q.Body.Note,&n)!=nil){return}
 x:=IndexRow32{q.Item,rev,n.ID,n.Title,n.Folder}
 if !q.Delete&&!safeIndex32(x){return}
 p,tag,e:=fetchIndex32(ctx,b,v,d)
 if errors.Is(e,c.ErrNotFound){if q.Delete{return};p=indexPage32{1,v,d,map[string]IndexRow32{}}}else if e!=nil||tag==""{return}
 if q.Delete{delete(p.Rows,q.Item)}else{if p.Rows[q.Item]==x{return};p.Rows[q.Item]=x}
 if len(p.Rows)>10000{return}
 data,e:=json.Marshal(p);if e!=nil||len(data)>indexCap32{return}
 _,_=b.Put(ctx,indexKey32(d),bytes.NewReader(data),int64(len(data)),&tag)
}
func readIndex32(ctx context.Context,b c.Backend,s *c.Snapshot) []IndexRow32{
 // Never enumerate arbitrary sidecars or load note/attachment objects.
 // Check every index row against exactly one live canonical head and its publisher.
 byRev:=map[string]string{};for dev,m:=range s.Devices{for _,r:=range m.Revisions{if _,ok:=byRev[r.ID];!ok||dev<byRev[r.ID]{byRev[r.ID]=dev}}}
 out:=map[string]IndexRow32{};needed:=map[string]bool{}
 for item,heads:=range s.Heads{if len(heads)==1&&heads[0].Kind=="note"&&!heads[0].Deleted{r:=heads[0];out[item]=IndexRow32{Item:item,Rev:r.ID};needed[byRev[r.ID]]=true}}
 var wg sync.WaitGroup;var mu sync.Mutex
 ctx,stop:=context.WithTimeout(ctx,950*time.Millisecond);defer stop()
 jobs:=make(chan string)
 for i:=0;i<3;i++{wg.Add(1);go func(){defer wg.Done();for dev:=range jobs{
  p,_,err:=fetchIndex32(ctx,b,s.VaultID,dev);if err!=nil{continue}
  mu.Lock();for key,x:=range p.Rows{if h,ok:=out[key];ok&&h.Rev==x.Rev&&byRev[x.Rev]==dev&&key==x.Item&&safeIndex32(x){out[key]=x}};mu.Unlock()
 }}()}
 for d:=range needed{if ctx.Err()!=nil{break};if hintID.MatchString(d){jobs<-d}}
 close(jobs);wg.Wait()
 result:=make([]IndexRow32,0,len(out));for _,x:=range out{result=append(result,x)};sort.Slice(result,func(i,j int)bool{return result[i].Item<result[j].Item});return result
}
