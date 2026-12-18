export function hello() {
  return {
    content: [{ type: 'text' as const, text: 'hello world from memory-mcp' }],
  }
}
