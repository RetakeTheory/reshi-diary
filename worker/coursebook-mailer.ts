import { WorkerEntrypoint } from "cloudflare:workers";
import { deliverCoursebookCode, type CoursebookMessage } from "../lib/coursebook-mail";

// A named RPC entrypoint only. There is no public HTTP handler for sending mail.
export class CoursebookMailer extends WorkerEntrypoint<Cloudflare.Env> {
  sendCode(message: CoursebookMessage) {
    return deliverCoursebookCode(this.env, message);
  }
}
