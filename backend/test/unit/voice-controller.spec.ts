import { VoiceController } from '../../src/voice/voice.controller';

describe('voice transcription raw audio contract', () => {
  it('passes a raw browser audio Buffer through transcription and Genie', async () => {
    const audio = Buffer.from('browser-audio');
    const sarvam = { transcribe: jest.fn().mockResolvedValue({ text: 'find dosa' }) };
    const agent = { handleMessage: jest.fn().mockResolvedValue({ conversationId: 'c1', reply: 'Dosa options', toolTraces: [] }) };
    const controller = new VoiceController(sarvam as never, agent as never);
    const result = await controller.transcribe({ headers: { 'content-type': 'audio/webm' }, body: audio, user: { userId: 'u1' } } as never);
    expect(sarvam.transcribe).toHaveBeenCalledWith(audio, 'audio/webm');
    expect(agent.handleMessage).toHaveBeenCalledWith({ userId: 'u1', message: 'find dosa' });
    expect(result).toMatchObject({ transcription: { text: 'find dosa' }, agent: { conversationId: 'c1' } });
  });

  it('streams a real completed Genie response and its returned tool trace as SSE', async () => {
    const agent = {
      handleMessage: jest.fn().mockImplementation(async (params: {
        onToolTrace?: (
          trace: { tool: 'search_restaurants'; args: Record<string, unknown>; startedAt: number; success: boolean; latencyMs: number },
          status: 'running' | 'completed' | 'failed',
          index: number,
        ) => void;
      }) => {
        params.onToolTrace?.({
          tool: 'search_restaurants',
          args: {},
          startedAt: 1,
          success: true,
          latencyMs: 23,
        }, 'completed', 0);
        return { conversationId: 'c2', reply: 'Found a place', toolTraces: [{ tool: 'search_restaurants', success: true, latencyMs: 23 }] };
      }),
    };
    const controller = new VoiceController({} as never, agent as never);
    const writes: string[] = [];
    const response = { status: jest.fn(), setHeader: jest.fn(), flushHeaders: jest.fn(), on: jest.fn(), write: (value: string) => writes.push(value), end: jest.fn(), destroyed: false };
    await controller.chatStream({ user: { userId: 'u1' } } as never, { message: 'find lunch' }, response as never);
    expect(response.setHeader).toHaveBeenCalledWith('Content-Type', 'text/event-stream; charset=utf-8');
    expect(writes.some(frame => frame.includes('event: status'))).toBe(true);
    expect(writes.some(frame => frame.includes('event: tool_trace') && frame.includes('completed'))).toBe(true);
    expect(writes.some(frame => frame.includes('event: message') && frame.includes('Found a place'))).toBe(true);
    expect(response.end).toHaveBeenCalled();
  });

  it('keeps legacy parsed-audio payload compatibility', async () => {
    const audio = Buffer.from('legacy-audio');
    const sarvam = { transcribe: jest.fn().mockResolvedValue({ text: 'hello' }) };
    const agent = { handleMessage: jest.fn().mockResolvedValue({ reply: 'Hi' }) };
    const controller = new VoiceController(sarvam as never, agent as never);
    await controller.transcribe({ headers: { 'content-type': 'audio/wav' }, body: { audio }, user: { userId: 'u1' } } as never);
    expect(sarvam.transcribe).toHaveBeenCalledWith(audio, 'audio/wav');
  });
});
