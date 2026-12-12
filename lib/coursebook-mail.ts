import { timingSafeEqual } from "node:crypto";

export type CoursebookMessage = {
  token: string;
  email: string;
  code: string;
  purpose: "register" | "reset";
};

type MailEnv = Pick<Cloudflare.Env, "COURSEBOOK_MAIL_TOKEN" | "RESEND_API_KEY" | "RESEND_FROM">;

export async function deliverCoursebookCode(env: MailEnv, input: CoursebookMessage, send = fetch) {
  const token = env.COURSEBOOK_MAIL_TOKEN;
  if (!token || typeof input?.token !== "string" || !/^[a-f0-9]{64}$/.test(input.token)
    || !/^[a-f0-9]{64}$/.test(token) || !timingSafeEqual(Buffer.from(input.token), Buffer.from(token))) return false;
  const { email, code, purpose } = input;
  if (typeof email !== "string" || email.length > 254 || !/^[a-z0-9._%+'-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(email)
    || typeof code !== "string" || !/^\d{8}$/.test(code) || (purpose !== "register" && purpose !== "reset")) return false;
  const key = env.RESEND_API_KEY?.trim();
  const address = env.RESEND_FROM?.trim().match(/(?:^|<)([^<>\s]+@[^<>\s]+)>?$/)?.[1];
  if (!key || !address) return false;
  const action = purpose === "register" ? "注册账号" : "重设密码";
  const response = await send("https://api.resend.com/emails", {
    method: "POST",
    signal: AbortSignal.timeout(8000),
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: `红课题本 <${address}>`,
      to: [email],
      subject: `【红课题本】${action}验证码`,
      text: `你正在红课题本${action}。验证码为 ${code}，10 分钟内有效，仅可使用一次。请勿分享。若非本人操作，请忽略此邮件。`,
      html: `<div lang="zh-CN" style="max-width:420px;margin:24px auto;padding:26px;font-family:system-ui,sans-serif;color:#24262e;border:1px solid #dfe1e7;border-radius:12px">
        <b style="color:#bd3834">红课题本</b><h2>${action}</h2><p>请在题本里输入这串数字</p>
        <p style="padding:16px;background:#fff5f3;color:#bd3834;letter-spacing:4px;font-size:28px;text-align:center"><strong>${code}</strong></p>
        <p style="font-size:14px;color:#575c69">10 分钟内有效，仅可使用一次。验证码请自己保管。若非本人操作，请忽略此邮件。</p></div>`,
    }),
  });
  if (!response.ok) console.error("Coursebook delivery unsuccessful", response.status);
  return response.ok;
}
