import { describe, expect, it, vi } from 'vitest';
import { convertResponseToAnthropic } from '../orchestrator/openai-bridge.js';

const tools = [
  {
    name: 'run_command',
    input_schema: {
      type: 'object',
      properties: {
        command: { type: 'string' },
        args: { type: 'array', items: { type: 'string' } },
        env: { type: 'string' },
      },
      required: ['command', 'args'],
    },
  },
  {
    name: 'write_file',
    input_schema: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        content: { type: 'string' },
      },
      required: ['path', 'content'],
    },
  },
];

function response(toolName: string, args: Record<string, unknown>) {
  return {
    model: 'deepseek-v4-pro',
    choices: [{
      message: {
        tool_calls: [{
          id: 'call-1',
          type: 'function',
          function: { name: toolName, arguments: JSON.stringify(args) },
        }],
      },
      finish_reason: 'tool_calls',
    }],
    usage: { prompt_tokens: 10, completion_tokens: 5 },
  };
}

describe('openai bridge tool input repair', () => {
  it('repairs recoverable tool input shapes using Anthropic tool schemas', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const converted = convertResponseToAnthropic(
        response('run_command', { command: 'node', args: '["--version"]', env: null }),
        tools,
      );

      expect(converted.content[0]).toMatchObject({
        type: 'tool_use',
        name: 'run_command',
        input: { command: 'node', args: ['--version'] },
      });
      expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('tool_input_repaired tool=run_command'));
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('does not rewrite json-shaped string file content', () => {
    const converted = convertResponseToAnthropic(
      response('write_file', { path: 'src/data.json', content: '["keep string"]\n' }),
      tools,
    );

    expect(converted.content[0].input).toEqual({
      path: 'src/data.json',
      content: '["keep string"]\n',
    });
  });

  it('unwraps only degenerate markdown auto-links in path fields', () => {
    const converted = convertResponseToAnthropic(
      response('write_file', { path: 'src/[notes.md](http://notes.md)', content: '' }),
      tools,
    );

    expect(converted.content[0].input.path).toBe('src/notes.md');
  });
});
