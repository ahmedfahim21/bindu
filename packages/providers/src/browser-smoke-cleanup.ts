/** Remove only the temporary owner's exact AWS resources from an isolated smoke store. */
import { BedrockAgentCoreClient, StopBrowserSessionCommand } from "@aws-sdk/client-bedrock-agentcore";
import { BedrockAgentCoreControlClient, DeleteBrowserProfileCommand } from "@aws-sdk/client-bedrock-agentcore-control";
import type { FixtureStore } from "./store.js";

export async function cleanupBrowserSmoke(store: FixtureStore, owner: string) {
  const state = await store.read<{profile?:{id:string}; lease?:{id:string;awsId?:string}}>("agentcore-owners", owner);
  const region = process.env.AWS_REGION;
  const data = new BedrockAgentCoreClient({ region });
  const control = new BedrockAgentCoreControlClient({ region });
  const missing = (error: Error) => { if (error.name !== "ResourceNotFoundException") throw error; };
  try {
    const lease = state?.lease;
    const stored = lease && await store.read<{session:{status:string}}>("agentcore-sessions",lease.id);
    if (lease?.awsId && stored?.session.status !== "closed") await data.send(new StopBrowserSessionCommand({
      browserIdentifier:process.env.BINDU_AGENTCORE_BROWSER_IDENTIFIER,sessionId:lease.awsId,
     })).catch((error: Error) => {
      if (error.name !== "ConflictException" || !/already terminated/i.test(error.message)) missing(error);
    });
    if (state?.profile) await control.send(new DeleteBrowserProfileCommand({profileId:state.profile.id})).catch(missing);
  } finally { data.destroy(); control.destroy(); }
}
