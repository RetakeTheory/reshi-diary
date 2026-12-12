import { WorkerEntrypoint } from "cloudflare:workers";
import { deliverCoursebookCode, type CoursebookMessage } from "../lib/coursebook-mail";
import { updateStudy, type StudyMessage } from "../lib/coursebook-sync";

// A named RPC entrypoint only. There is no public HTTP handler for sending mail.
export class CoursebookMailer extends WorkerEntrypoint<Cloudflare.Env> {
  study(message: StudyMessage) {
    return updateStudy(this.env, message);
  }
  sendCode(message: CoursebookMessage) {
    return deliverCoursebookCode(this.env, message);
  }
}
