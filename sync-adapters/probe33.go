// SPDX-License-Identifier: GPL-3.0-only
package syncadapters

import (
 "bytes"
 "context"
 "crypto/rand"
 "errors"
 "fmt"
 "io"
 "strings"
 "sync"

 core "inkstone/synccore"
)

// At most the call site's bounded fan-out (2/3/4); drain all requests before
// reporting a result. Never race a real write against an uncompleted probe.
func together33(fs ...func() error)error{
 var w sync.WaitGroup
 errs:=make([]error,len(fs))
 for i,f:=range fs{w.Add(1);go func(){defer w.Done();errs[i]=f()}()}
 w.Wait();return errors.Join(errs...)
}

// For remote DAV/S3 only. Run the *real backend* end to end: the successful
// CAS of a simultaneous pair is itself the same-size replacement test.
// Observe its bytes after both wrong-precondition attempts; never substitute
// response headers for publication/readback or for the old vault guard.
func Probe33(ctx context.Context,b conditionalBackend)(cap Capability,err error){
 id:="probes/"+strings.ToLower(rand.Text())
 var keys []string
 err=together33(func()error{
  f,_,e:=b.Get(ctx,"meta/vault.json");if e==nil{f.Close();return fmt.Errorf("probe requires separate namespace: %w",ErrWeakStore)};if errors.Is(e,core.ErrNotFound){return nil};return e
 },func()error{var e error;keys,e=b.List(ctx,"probes/");return e})
 if err!=nil{return};for _,k:=range keys{if k==id{return cap,core.ErrIntegrity}}
 values:=[]string{"inkstone-33:0","inkstone-33:a","inkstone-33:b"}
 put:=func(v,t string)error{_,e:=b.Put(ctx,id,strings.NewReader(v),int64(len(v)),&t);return e}
 read:=func(v string)(string,error){r,i,e:=b.Get(ctx,id);if e!=nil{return "",e};defer r.Close();x,e:=io.ReadAll(io.LimitReader(r,int64(len(v))+1));if e!=nil{return "",e};if !bytes.Equal(x,[]byte(v))||i.Validator==""{return "",ErrWeakStore};return i.Validator,nil}
 cap.Read=true;if err=put(values[0],"");err!=nil{return};cap.Write=true
 old,e:=read(values[0]);if e!=nil{return cap,e}
 var result [2]error
 start:=make(chan struct{});var wg sync.WaitGroup
 for i:=0;i<2;i++ {wg.Add(1);go func(){defer wg.Done();<-start;result[i]=put(values[i+1],old)}()};close(start);wg.Wait()
 win:=-1;loss:=-1
 for i,e:=range result{switch{case e==nil:if win>=0{return cap,ErrWeakStore};win=i;case errors.Is(e,core.ErrPrecondition)||errors.Is(e,ErrBusy):loss=i;default:return cap,e}}
 if win<0||loss<0{return cap,ErrWeakStore}
 tag,e:=read(values[win+1]);if e!=nil{return cap,e};if tag==old{return cap,ErrWeakStore}
 // Busy during the concurrent contest is only admissible if that exact
 // losing writer cannot publish its stale token once the winner is durable.
 reject:=func(v,t string)error{e:=put(v,t);if errors.Is(e,core.ErrPrecondition){return nil};if e!=nil{return e};return ErrWeakStore}
 if err=together33(func()error{return reject(values[loss+1],old)},func()error{return reject(values[0],"")});err!=nil{return}
 err=together33(func()error{t,e:=read(values[win+1]);if e!=nil{return e};if t!=tag{return ErrWeakStore};return nil},func()error{
  ks,e:=b.List(ctx,"probes/");if e!=nil{return e};for _,k:=range ks{if k==id{return nil}};return ErrWeakStore
 });if err!=nil{return}
 if c,ok:=b.(probeCleaner);ok{if err=c.removeProbe(ctx,id,tag);err!=nil{return}}
 return Capability{Read:true,Write:true,StrongValidator:true,ConditionalWrites:true,Readback:true,Enumeration:true},nil
}

