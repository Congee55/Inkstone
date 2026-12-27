package client

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"errors"
	a "inkstone/syncadapters"
	c "inkstone/synccore"
	"net"
	"strings"
)

func davDiagnostic(e error) (string, string) {
	var cert *tls.CertificateVerificationError
	var name x509.HostnameError
	var nt net.Error
	var hs *a.DAVStatus38
	switch {
	case errors.As(e, &hs):
		switch hs.Code {
		case 409:
			return "DAV_PARENT", "请求与远端资源状态冲突（409）。"
		case 507:
			return "DAV_SPACE", "远端存储空间不足（507）。"
		case 423:
			return "DAV_LOCKED", "远端资源正在被锁定（423）。"
		case 502, 504:
			return "DAV_GATEWAY", "WebDAV 网关暂时不可用。"
		case 405, 501:
			return "DAV_METHOD", "服务不支持本次所需的 WebDAV 操作。"
		}
	case errors.Is(e, a.ErrDAVFile):
		return "DAV_FILE", "这里需要独立文件夹地址，不是 .json 快照或备份文件。原有文件未改动。"
	case errors.Is(e, a.ErrDAVRoot):
		return "DAV_ROOT", "请选择单独新建的同步文件夹，不要使用整个网盘根目录。"
	case errors.Is(e, a.ErrDAVOAuth):
		return "DAV_AUTH_MODE", "这是 InfiniCLOUD 的 OAuth 地址。请从 My Page 复制 Apps Connection 的 /dav/ 地址，使用 Connection ID 和 Apps Password。"
	case errors.Is(e, a.ErrDAVNoFolder):
		return "DAV_NO_FOLDER", "找不到这个同步文件夹。请先在网盘新建独立空文件夹，再填写它的完整地址。"
	case errors.Is(e, a.ErrDAVFolderAccess):
		return "DAV_FORBIDDEN", "服务拒绝访问此文件夹或本次操作（403）。请核对该账号的文件夹读写权限。"
	case errors.Is(e, a.ErrStoreLogin):
		return "DAV_LOGIN", "WebDAV 未接受账号或应用密码（401）。使用 InfiniCLOUD 时请填写 Connection ID 和 Apps Password。"
	case errors.Is(e, a.ErrStoreLimit):
		return "DAV_LIMIT", "服务繁忙或限制请求次数，请稍后重试。"
	case errors.Is(e, a.ErrDAVNotEmpty), errors.Is(e, errTargetPopulated):
		return "DAV_OCCUPIED", "这个目录已有内容，未新建或覆盖笔记库。已有砚记同步库请选“加入已有库”，否则请换独立空文件夹。"
	case errors.Is(e, a.ErrDAVLayout), errors.Is(e, a.ErrDAVBadList):
		return "DAV_LIST", "未确认目录结构。请检查是否为 WebDAV 文件夹，且没有混用两种布局。未写入笔记。"
	case errors.Is(e, a.ErrDAVClaim):
		return "DAV_INCOMPLETE", "此项有一笔尚未完成的远端发布。请稍后重试；如持续出现，请保留原目录，从已核对的备份恢复到新目录。不会抢占或覆盖旧版本。"
	case errors.Is(e, a.ErrDAVMove):
		return "DAV_NO_ATOMIC_MOVE", "服务未证明文件发布时能防止覆盖。没有写入笔记；已有库可只读，新建双向库请换兼容服务。"
	case errors.Is(e, a.ErrWeakStore):
		s := e.Error()
		if strings.Contains(s, "validator") || strings.Contains(s, "initial probe") {
			return "DAV_VERSION", "服务未提供稳定的文件版本标记，不能安全更新这个旧布局。已有库可只读；请在新空目录试用兼容布局。"
		}
		return "DAV_CONDITIONS", "服务的并发写入检查未通过；不会写入笔记。已有库可只读；旧布局可在另一空目录尝试兼容布局。"
	case errors.Is(e, c.ErrVaultMismatch):
		return "DAV_VAULT", "目录中的库编号和所填编号不同。请核对另一台设备的库编号，未覆盖数据。"
	case errors.Is(e, c.ErrRemoteReset):
		return "DAV_HISTORY", "远端历史和这台设备上次确认的历史不一致。已暂停，请先核对目录和恢复记录。"
	case errors.As(e, &cert), errors.As(e, &name):
		return "DAV_TLS", "无法验证服务的 HTTPS 证书，未向其他地址转发凭据。"
	case errors.Is(e, context.DeadlineExceeded), errors.As(e, &nt):
		return "DAV_NETWORK", "暂时无法与 WebDAV 服务正常通信，请检查网络后重试。"
	}
	return "", ""
}
