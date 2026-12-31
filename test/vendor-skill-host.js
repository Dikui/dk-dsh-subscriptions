import { pathToFileURL } from 'node:url';

// Real Cordis registries; only conversation identities and session storage are synthetic.
export async function vendorSkillHost(hostRequire, { legacy = false, withAgents = true } = {}) {
  const load = name => import(pathToFileURL(hostRequire.resolve(`@deepseek-ai/${name}`)).href);
  const [{ Context }, { ToolsService }, { SkillRegistry }, { SystemPrompt, renderPrompt }] = await Promise.all([
    load('cordis'), load('dsh-tools'), load('dsh-skill'), load('dsh-system-prompt'),
  ]);
  const ctx = new Context(), agents = new Map();
  if (withAgents) ctx.provide('agents', { list: () => [...agents.values()] });
  ctx.provide('sessionProjections', { register: async () => ({ stateOf: () => undefined }) });
  await ctx.plugin(SystemPrompt, { includeHarnessIdentity: false });
  let capture;
  if (legacy) {
    ctx.provide('tools', { register() { throw new Error('Legacy register ignores scopes'); }, get() {} });
  } else {
    await ctx.plugin(ToolsService);
    const { NativeToolRegistry, ToolStep } = await load('dsh-tools/pipeline');
    ctx.tools.setRoot(new NativeToolRegistry());
    capture = scope => ToolStep.capture(ctx.tools, scope);
  }
  await ctx.plugin(SkillRegistry);
  const sessionAgent = id => {
    const agent = { session: { id } };
    agents.set(id, agent);
    return agent;
  };
  return { ctx, tools: ctx.tools, sessionAgent,
    nextTools: agent => new Map(ctx.tools.getAll(agent).map(tool => [tool.name, tool])),
    prompt: async scope => renderPrompt(await ctx.systemPrompt.assemble({ scope, toolStep: capture(scope) })),
    supportsOnDemand: typeof ctx.tools.include === 'function',
    close: () => ctx.fiber.dispose() };
}
