// SPDX-License-Identifier: GPL-3.0-only
package client
import ("bytes";"context";"encoding/json";"io";"time"; c "inkstone/synccore")
// Read exactly one marker inside the selected provider root. No namespace-wide
// searching, no capability probe, no registration of a device/empty library.
func discover33(ctx context.Context, root string, q Request)(Reply,error){
 var out Reply
 if !idRE.MatchString(q.Local)||!q.ReadOnly||q.Vault!=""||q.Key!=""||q.Target!=nil||q.Rollback!=nil||q.BackupID!=""||q.Pair!=nil||q.ResumeHandle!=""||q.DraftHandle!=""||len(q.Endpoint)>2048{return out,c.ErrUnconfirmed}
 switch q.Provider{case "webdav","s3","folder","hub":default:return out,c.ErrUnsupported}
 ctx,cancel:=context.WithTimeout(ctx,6*time.Second);defer cancel()
 b,end,e:=open(ctx,root,q);if e!=nil{return out,e};defer end()
 rd,info,e:=b.Get(ctx,"meta/vault.json");if e!=nil{return out,e};defer rd.Close()
 data,e:=io.ReadAll(io.LimitReader(rd,4097));if e!=nil{return out,e}
 var v c.Vault;if len(data)>4096||(info.Size>=0&&info.Size!=int64(len(data)))||json.Unmarshal(data,&v)!=nil||v.Version!=c.Protocol||!idRE.MatchString(v.ID)||v.Retired!=""{return out,c.ErrIntegrity}
 canonical,e:=json.Marshal(v);if e!=nil||!bytes.Equal(canonical,data){return out,c.ErrIntegrity}
 out.VaultFound33=v.ID;return out,nil
}
