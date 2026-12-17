/**
 * 业务错误码：HTTP 状态码表达传输语义，code 表达业务语义。
 * 规则：code = HTTP 状态码 * 100 + 序号，0 表示成功。
 */
export enum ErrorCode {
  OK = 0,
  BAD_REQUEST = 40000,
  UNAUTHORIZED = 40100,
  FORBIDDEN = 40300,
  /** B3-3c：小程序/员工端低于最低支持版本，需强制更新 */
  CLIENT_VERSION_UNSUPPORTED = 40301,
  /** B3-3c：灰度只读模式下拦截下单/支付/核销等写操作 */
  MINI_READONLY_MODE = 40302,
  NOT_FOUND = 40400,
  METHOD_NOT_ALLOWED = 40500,
  CONFLICT = 40900,
  UNPROCESSABLE_ENTITY = 42200,
  TOO_MANY_REQUESTS = 42900,
  INTERNAL_SERVER_ERROR = 50000,
  /** 强制审计写入失败：请求已拒绝（fail-closed），需按日志排查审计表/连接 */
  AUDIT_WRITE_FAILED = 50001,
  NOT_IMPLEMENTED = 50100,
  SERVICE_UNAVAILABLE = 50300,
}
