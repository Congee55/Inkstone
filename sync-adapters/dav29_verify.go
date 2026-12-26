package syncadapters

import (
	"bytes"
	"context"
	"crypto/rand"
	c "inkstone/synccore"
	"strings"
	"time"
)

func IsDAVScratchKey(k, device string) bool {
	p := strings.Split(k, "/")
	return len(p) == 4 && p[0] == "checks" && p[1] == device && p[2] == "probes" && validSegment(p[3])
}

// Verify standard MOVE Overwrite:F itself before probing the higher-level logical backend.
// Only random synthetic files under the disposable capability area, never an existing user item.
func (s *davSlots) VerifyPublication(ctx context.Context, dev string) error {
	if !validSegment(dev) {
		return c.ErrIntegrity
	}
	base := davSlotRoot + "/checks-private/" + dev + "/" + strings.ToLower(rand.Text()) + "/"
	tmp := []string{"source-a", "source-b"}
 vals:=[]string{"c33-dav-probe-A","c33-dav-probe-B"}
 if e:=s.w.ensureParents(ctx,base+"stage");e!=nil{return e}
 var created [2]bool; var moved [2]bool
 defer func(){
 clean,stop:=context.WithTimeout(context.WithoutCancel(ctx),5*time.Second);defer stop()
 var tasks []func()error
 for i,k:=range tmp{if created[i]&&!moved[i]{tasks=append(tasks,func()error{r,e:=s.w.request(clean,"DELETE",base+k,false,nil,0,nil);if e==nil{r.Body.Close()};return nil})}}
 if moved[0]||moved[1]{tasks=append(tasks,func()error{r,e:=s.w.request(clean,"DELETE",base+"contest",false,nil,0,nil);if e==nil{r.Body.Close()};return nil})}
 _=together33(tasks...)
 }()
 // Independent, exclusively owned, small scratch paths only (max 4 in flight).
 var codes [2]int
 tasks:=[]func()error{}
 for i:=0;i<2;i++{
 tasks=append(tasks,func()error{r,e:=s.w.request(ctx,"MKCOL",base+"reserve",true,nil,0,nil);if e!=nil{return e};defer r.Body.Close();codes[i]=r.StatusCode;return nil},
 func()error{r,e:=s.w.request(ctx,"PUT",base+tmp[i],false,strings.NewReader(vals[i]),int64(len(vals[i])),map[string]string{"If-None-Match":"*"});if e!=nil{return e};defer r.Body.Close();if r.StatusCode!=201{return davStatus("PUT",r.StatusCode)};created[i]=true;return nil})
 }
 if e:=together33(tasks...);e!=nil{return e};if codes[0]!=201{codes[0],codes[1]=codes[1],codes[0]};if codes[0]!=201||(codes[1]!=405&&codes[1]!=412){return ErrDAVMove}
 move:=func(i int)error{dest:=s.w.target(base+"contest",false);r,e:=s.w.request(ctx,"MOVE",base+tmp[i],false,nil,0,map[string]string{"Destination":dest.String(),"Overwrite":"F"});if e!=nil{return e};defer r.Body.Close();codes[i]=r.StatusCode;if codes[i]==201{moved[i]=true};if codes[i]!=201&&codes[i]!=412&&codes[i]!=204&&codes[i]!=405&&codes[i]!=501{return davStatus("MOVE",codes[i])};return nil}
 if e:=together33(func()error{return move(0)},func()error{return move(1)});e!=nil{return e};win:=0;if codes[0]!=201{win=1};lose:=1-win
 if codes[win]!=201||codes[lose]!=412{return ErrDAVMove}
 // A fresh read after both a simultaneous loser and a sequential non-overwrite
 // rejection proves the bytes come from the one winning publication.
 first,e:=s.read(ctx,base+"contest");if e!=nil{return e};if !bytes.Equal(first,[]byte(vals[win])){return ErrDAVMove}
 if e=move(lose);e!=nil{return e};if codes[lose]!=412{return ErrDAVMove}
 final,e:=s.read(ctx,base+"contest");if e!=nil{return e};if !bytes.Equal(first,final){return ErrDAVMove};return nil
}
