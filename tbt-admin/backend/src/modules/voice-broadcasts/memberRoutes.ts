import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  answerVoiceCall,
  declineVoiceCall,
  endVoiceCall,
  incomingVoiceCall,
  markVoiceCallRang,
  notifyVoiceCall,
} from '../../lib/inAppVoiceCalls.js';

// Member side of in-app Voice Broadcast calls (/api/user/voice-calls, JWT cookie).
// Every write is limited to the member's own call.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Req = FastifyRequest<{ Params: { id: string } }>;

const GONE = 'This call has ended.';
const ok = (reply: FastifyReply, data: unknown) => reply.send({ success: true, data, error: null });
const fail = (reply: FastifyReply, status: number, error: string) => reply.status(status).send({ success: false, data: null, error });

/** Runs a write on the member's own call; tells their other devices when it took effect. */
const callAction = (act: (req: Req, memberId: string) => Promise<boolean>, tellOthers: boolean) =>
  async (req: Req, reply: FastifyReply) => {
    if (!UUID.test(req.params.id)) return fail(reply, 400, 'Invalid call id');
    const memberId = req.memberId!;
    if (!(await act(req, memberId))) return fail(reply, 409, GONE);
    if (tellOthers) notifyVoiceCall(req.server.io, [memberId]);
    return ok(reply, { id: req.params.id });
  };

export async function voiceCallMemberRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', fastify.authenticateUser);
  const db = fastify.prisma;

  fastify.get('/incoming', async (req, reply) => ok(reply, await incomingVoiceCall(db, req.memberId!)));
  fastify.post('/:id/ringing', callAction((req, m) => markVoiceCallRang(db, m, req.params.id), false));
  fastify.post('/:id/answer', callAction((req, m) => answerVoiceCall(db, m, req.params.id), true));
  fastify.post('/:id/decline', callAction((req, m) => declineVoiceCall(db, m, req.params.id), true));
  fastify.post('/:id/end', callAction((req, m) => {
    const s = Number((req.body as { seconds?: unknown } | null)?.seconds);
    return endVoiceCall(db, m, req.params.id, Number.isFinite(s) ? s : 0);
  }, false));
}
