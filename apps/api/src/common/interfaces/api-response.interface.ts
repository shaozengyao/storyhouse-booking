export interface ApiResponse<T> {
  code: number;
  message: string;
  data: T | null;
  traceId: string | null;
}
