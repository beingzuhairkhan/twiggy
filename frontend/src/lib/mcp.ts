import { API_URL, session, ApiError } from "@/lib/api";
let sessionId: string | null = null;
let sessionToken: string | null = null;
let requestId = 0;
async function responseError(response: Response, fallback: string): Promise<ApiError> {
  const body = await response.text().catch(() => "");
  try {
    const payload = JSON.parse(body) as { message?: string; error_description?: string; error?: { message?: string; error_description?: string } };
    return new ApiError(payload.message ?? payload.error_description ?? payload.error?.message ?? payload.error?.error_description ?? fallback, response.status);
  } catch {
    return new ApiError(body.trim().slice(0, 500) || fallback, response.status);
  }
}
async function rpc<T>(method: string, params: Record<string, unknown>, initialize = false): Promise<T> {
  if (!session.access) throw new ApiError("Sign in to use Genie ordering tools.", 401);
  let response: Response;
  try { response = await fetch(`${API_URL}/mcp`, { method:"POST", headers:{"Content-Type":"application/json",Accept:"application/json, text/event-stream",Authorization:`Bearer ${session.access}`,...(sessionId?{"mcp-session-id":sessionId}:{})}, body:JSON.stringify({jsonrpc:"2.0",id:++requestId,method,params}), signal:AbortSignal.timeout(20000) }); }
  catch (cause) { throw new ApiError(cause instanceof Error && cause.name === "TimeoutError" ? "The order service took too long to respond." : "Could not reach the order service.",0); }
  if (!response.ok) throw await responseError(response, "The ordering service could not prepare this request.");
  if (initialize) {
    sessionId = response.headers.get("mcp-session-id");
    if (!sessionId) throw new ApiError("The order service did not expose its MCP session header. Check backend CORS configuration.", response.status);
  }
  const raw=await response.text(); const data=raw.split(/\r?\n/).filter(line=>line.startsWith("data:")).map(line=>line.slice(5).trim()).join("\n");
  const result=JSON.parse(data||raw) as {result?:T;error?:{message:string}};
  if(result.error)throw new ApiError(result.error.message,500);
  return result.result as T;
}
export async function callTool<T>(name:string,args:Record<string,unknown>):Promise<T>{
  if(!session.access)throw new ApiError("Sign in to use Genie ordering tools.",401);
  if(sessionToken!==session.access){sessionId=null;sessionToken=session.access;}
  if(!sessionId) { await rpc("initialize",{protocolVersion:"2025-03-26",capabilities:{},clientInfo:{name:"Twiggy Genie Web",version:"1.0.0"}},true); const initialized=await fetch(`${API_URL}/mcp`,{method:"POST",headers:{"Content-Type":"application/json",Accept:"application/json, text/event-stream",Authorization:`Bearer ${session.access}`,"mcp-session-id":sessionId!},body:JSON.stringify({jsonrpc:"2.0",method:"notifications/initialized"}),signal:AbortSignal.timeout(20000)}); if(!initialized.ok)throw await responseError(initialized,"The ordering session could not be started."); }
  const response=await rpc<{content?:{type:string;text?:string}[];structuredContent?:T;isError?:boolean}>("tools/call",{name,arguments:args});
  if(response.isError) {
    const text = response.content?.find(item => item.type === "text")?.text;
    let message = text || "Tool request failed.";
    try {
      const payload = JSON.parse(message) as { message?: string; error?: { message?: string } };
      message = payload.error?.message ?? payload.message ?? message;
    } catch {}
    throw new ApiError(message,422);
  }
  if(response.structuredContent)return response.structuredContent;
  const text=response.content?.find(x=>x.type==="text")?.text;
  return text?JSON.parse(text) as T:undefined as T;
}
