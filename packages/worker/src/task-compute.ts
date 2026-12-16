// Pure, dependency-free compute classifier for task prompts. Safe to import in a browser.
// It looks for a request to *execute* a local workload (an imperative verb at the head of a
// clause), not for hardware keywords, so authoring, discussion and questions stay on the CPU.

export type ComputeIntent = {
  torch?: true;
  devicePinned?: true;
  localOnly?: true;
  systemPython?: true;
  // The prompt names the Python environment to run in (a launcher, an interpreter path, a venv).
  environmentPinned?: true;
  demand: 'cpu' | 'prefer-gpu' | 'require-gpu';
  backend: 'any' | 'cuda' | 'rocm' | 'metal';
  minVramBytes: number;
  workload: 'general' | 'build' | 'test' | 'ml' | 'graphics' | 'compute';
  reason: string;
};

type Workload = ComputeIntent['workload'];
type Backend = ComputeIntent['backend'];

export const computePromptLimit = 4000;
const MAX_VRAM_BYTES = 1024 ** 4;
const CONTINUATION_WORDS = 12;

// The only strings ever returned as `reason`; no prompt text is echoed.
const REASON = {
  general: 'No local accelerated execution requested',
  cpuOnly: 'CPU-only execution requested',
  remote: 'Execution happens on a remote service',
  workload: 'Local workload benefits from a GPU',
  fallback: 'GPU preferred with CPU fallback',
  gpuOnly: 'GPU explicitly required',
  backend: 'Execution needs a specific GPU backend',
  vram: 'Execution needs a minimum amount of GPU memory',
  continuation: 'Continues the previous task',
} as const;

const RANK = { cpu: 0, 'prefer-gpu': 1, 'require-gpu': 2 } as const;
const HEAVY = new Set<Workload>(['ml', 'graphics', 'compute']);

// Words that may precede the verb of a request ("could you please just run ...").
const LEAD = new Set(
  "please can could would will you i we i'd want need like to let's lets go ahead just actually now next first finally also ok okay hey kindly locally quickly again so yes sure great help me us try".split(
    ' ',
  ),
);
const NEGATION = new Set(["don't", 'dont', 'never', 'no', 'not']);
const DIRECT = new Map<string, Workload>([
  ['train', 'ml'],
  ['retrain', 'ml'],
  ['finetune', 'ml'],
  ['infer', 'ml'],
  ['simulate', 'compute'],
  ['build', 'build'],
  ['rebuild', 'build'],
  ['compile', 'build'],
  ['test', 'test'],
  ['lint', 'test'],
  ['typecheck', 'test'],
]);
const GENERIC = new Set(
  'run rerun execute launch start begin resume restart retry repeat redo do perform generate evaluate benchmark'.split(
    ' ',
  ),
);
// "render"/"bake" are also everyday UI verbs, so they need a graphics object.
const SCENE =
  /\b(?:scenes?|frames?|animation|shots?|sequence|3d|ray ?trac\w*|path ?trac\w*|shaders?|mesh(?:es)?|textures?|light(?:ing|maps?))\b/;
const NOUNS: [Workload, RegExp][] = [
  [
    'ml',
    /\b(?:train(?:ing)?|inference|finetun\w*|epochs?|checkpoints?|embeddings?|neural|llm|diffusion|transformer|(?:language|ml|ai|vision) models?|model weights)\b/,
  ],
  ['graphics', /\b(?:render(?:s|ing)?|ray ?trac\w*|path ?trac\w*)\b/],
  ['compute', /\b(?:simulat\w*|monte carlo|n-body|numerical|solver)\b/],
  ['build', /\b(?:build|compil\w*|bundle)\b/],
  ['test', /\b(?:tests?|lint\w*|typecheck\w*|specs?)\b/],
];
const BACKENDS: [Backend, RegExp][] = [
  ['cuda', /\bcuda\b/],
  ['rocm', /\brocm\b/],
  ['metal', /\bmetal\b|\bmps\b/],
];

const CLAUSE = /,|:|\s-\s|\b(?:and|then|but|before|after|once|while)\b/;
const REQUEST = /^(?:please|can you|could you|would you|will you)\b/;
const ATTACHED =
  /^(?:(?:it|this|that|which)\s+(?:needs?|requires?|must|only|has to|should)|(?:gpu|cuda|rocm|metal|mps)[- ](?:is )?(?:only|required|mandatory|preferred|optional)|(?:use|requires?) (?:a |the )?(?:gpu|cuda|rocm|metal|mps)|(?:at least )?\d+ ?(?:gb|gib) (?:of )?vram|cpu (?:is )?(?:fine|ok|okay|acceptable))\b/;
const USE_TO = /\buse (?:the |a |my )?(gpu|cuda|rocm|metal|mps) to\b/g;
const GPU_USE =
  /\b(?:on|with|using|use|via|needs?|requires?) (?:the |a |an |my )?(?:\w+ )?(?:gpus?|cuda|rocm|metal|mps)\b|\b(?:gpu|cuda|rocm|metal|mps) (?:benchmarks?|kernels?|jobs?|workloads?)\b/;
const NOT_CPU = /\b(?:not|never|no) (?:on |use |using )?(?:the )?cpu\b/g;
const GPU_ONLY =
  /\bgpu[- ]only\b|\bonly (?:on|with) (?:a |the )?gpu\b|\b(?:requires?|needs?|must (?:use|have|run on)|has to (?:use|run on)) (?:a |an |the )?(?:\w+ )?gpus?\b|\b(?:gpu|cuda|rocm|metal|mps) (?:is )?(?:required|mandatory)\b|\b(?:not|never) (?:on |use |using )?(?:the )?cpu\b|\bno cpu\b/;
// Unambiguous CPU-only wording, as opposed to a CPU that is merely named ("run on CPU if needed").
const CPU_HARD =
  /\bcpu[- ]only\b|\bonly (?:on )?(?:the )?cpu\b|\bno gpus?\b|\bwithout (?:a |the |any )?gpus?\b|\b(?:don't|never|not) use (?:a |the |any )?(?:gpus?|cuda|rocm|metal|mps)\b/g;
const CPU_ONLY = new RegExp(
  `${CPU_HARD.source}|\\b(?:on|using|with|use) (?:the |just the )?cpu\\b|\\bgpu (?:is )?(?:not|isn't) (?:needed|required|available)\\b`,
);
// The CPU named as what to fall back to.
const CPU_FALLBACK =
  /\bfall ?back\b|\b(?:otherwise|else|or) (?:use |on |just |the )*cpu\b|\bcpu is (?:fine|ok|okay|acceptable)\b/;
const FALLBACK =
  /\bif (?:one is |it's |it is |there's one )?(?:available|possible|present)\b|\bwhen available\b|\bfall ?back\b|\b(?:otherwise|else|or) (?:use |on |just |the )*cpu\b|\bprefer(?:ably|red|s)?\b|\boptional(?:ly)?\b|\bcpu is (?:fine|ok|okay|acceptable)\b/;
const NO_FALLBACK = /\b(?:no|without|never|don't) (?:\w+ )?fall ?back\b/;
const REMOTE =
  /\b(?:in|on|via|through|using|with|to|from) (?:the |a |an |our |their |my )?(?:\w+ ){0,2}(?:cloud|remote|hosted|api|endpoint|cluster|server)\b|\bremotely\b|\bover ssh\b/;
const LOCAL = /\b(?:local(?:ly)?|this machine|my machine|on[- ]device|offline)\b/;
const MEMORY = '(?:vram|gpu(?: memory)?|video (?:memory|ram)|graphics memory)';
const VRAM_AFTER = new RegExp(`(\\d+(?:\\.\\d+)?)\\s*(gib|gb|g|mib|mb)\\s*(?:of\\s+)?${MEMORY}`);
const VRAM_BEFORE = new RegExp(`${MEMORY}[^\\d.]{0,24}(\\d+(?:\\.\\d+)?)\\s*(gib|gb|g|mib|mb)\\b`);
// Pieces of a directly typed Python command. None of them captures.
const ASSIGN = String.raw`(?:\w+=\S+\s+)*`;
// An interpreter given by path: .venv/bin/python, venv\scripts\python.exe, /opt/py/bin/python3.
const PY_PATH = String.raw`[\w.~:$\\/-]*[\\/]python[\d.]*(?:\.exe)?`;
const PY_QUOTED = String.raw`"[^"\n]*[\\/]python[\d.]*(?:\.exe)?"|'[^'\n]*[\\/]python[\d.]*(?:\.exe)?'`;
const PY_VERSION = String.raw`-\d[\d.]*(?:-(?:32|64))?`;
const PY_ANY = String.raw`(?:${PY_PATH}|${PY_QUOTED}|python[\d.]*(?:\.exe)?|py(?:\.exe)?(?:\s+${PY_VERSION})?)`;
// An interpreter that selects one environment: a path, a minor version, or `py -3.12`.
const PY_PINNED = String.raw`(?:${PY_PATH}|${PY_QUOTED}|python\d\.\d+(?:\.exe)?|py(?:\.exe)?\s+${PY_VERSION})`;
const RUNNER = String.raw`(?:torchrun|accelerate launch)`;
const ARGS = String.raw`\s+(?:--?\w|\S+\.py\b)`;
// Launchers that run a command inside the project's (or a named) environment.
const LAUNCH = String.raw`(?:uv|poetry|pipenv|pdm|hatch|rye|pixi|conda|mamba|micromamba)\s+run`;
const LAUNCH_FLAGS = String.raw`(?:\s+(?:(?:-n|--name|-p|--prefix|--with|--with-requirements|--with-editable|--python|--project|--directory|--group|--extra|--env-file|--cwd|-e|--env|--package)\s+(?!-)\S+|--?\w[\w-]*(?:=\S+)?|--(?=\s)))*`;
const PY_TOOLS = String.raw`(?:pytest|py\.test|ruff|mypy|pyright|black|flake8|pylint|tox|nox|coverage|jupyter|ipython|streamlit|uvicorn|gunicorn|flask|celery|alembic|django-admin|pre-commit|maturin|mkdocs|sphinx-build)(?![\w-])`;
// What a launcher runs: an interpreter, a script, a known tool, or a word followed by a flag
// or a path. The lookahead keeps prose about the launcher ("uv run is slow") out.
const LAUNCHED = String.raw`(?:(?:${PY_ANY}|${RUNNER})${ARGS}|\S+\.py\b|${PY_TOOLS}|(?!(?:is|was|does|did|has|had|should|will|would|can|could|might|commands?|and|or|vs|to|in|on|for|with|the|a|an|it|that|this)\b)[a-z][\w-]*\s+(?:--?\w|\S*[\\/]\S*|\S+\.\w+))`;
const PINNED_COMMAND = String.raw`(?:${LAUNCH}${LAUNCH_FLAGS}\s+${LAUNCHED}|${PY_PINNED}${ARGS})`;
const PLAIN_COMMAND = String.raw`(?:${PY_ANY}|${RUNNER})${ARGS}`;
// "source .venv/bin/activate && ..." selects the environment for the command after it.
const ACTIVATE = String.raw`(?:source\s+\S*activate(?:\.\w+)?|\S*[\\/]activate(?:\.bat|\.ps1)?|(?:conda|mamba|micromamba)\s+activate\s+\S+|workon\s+\S+)\s*&&\s*`;
// "Please run <command>", optionally with the command in quotes.
const RUN_VERB = String.raw`(?:(?:${[...LEAD].join('|')}|and|then)[,\s]+)*(?:run|rerun|execute|launch|start)\s+[\x60'"]?`;
// A prompt that is itself a shell command: a launcher followed by a flag or a script.
const COMMAND = new RegExp(`^${ASSIGN}(?:${ACTIVATE}${ASSIGN})?(?:${PINNED_COMMAND}|${PLAIN_COMMAND})`);
// A command that names its Python environment; group 1 is the verb asking to run it, if any.
const PINNED_RUN = new RegExp(
  `^(${RUN_VERB})?${ASSIGN}(?:${ACTIVATE}${ASSIGN}(?:${PINNED_COMMAND}|${PLAIN_COMMAND})|${PINNED_COMMAND})`,
);
// Everything up to what the interpreter runs, so an environment's name is not read as a workload.
const PINNED_HEAD = new RegExp(
  `^(?:${RUN_VERB})?${ASSIGN}(?:${ACTIVATE}${ASSIGN})?(?:${LAUNCH}${LAUNCH_FLAGS}\\s+)?(?:${PY_ANY}(?=\\s))?`,
);
const PY_TEST_TOOL = /\b(?:pytest|py\.test|unittest|tox|nox|ruff|mypy|pyright|flake8|pylint|coverage)\b/;
// Standalone local commands are common in coding threads. Keep quoted
// examples, diagnostic prose, help requests and multi-line logs out.
function buildCommand(sentence: string): Workload | undefined {
  if (COMMAND_INFO.test(sentence)) return;
  const match =
    /^(?:(?:npm|pnpm|yarn|bun)(?: run)?|cargo|go|dotnet|gradle|mvn) (build|compile|test|check|lint|typecheck)\b/.exec(
      sentence,
    );
  if (match) return /^(build|compile)$/.test(match[1]) ? 'build' : 'test';
  if (/^(?:pytest|vitest|jest|node --test|python3? -m pytest)\b/.test(sentence)) return 'test';
  if (/^(?:make(?:$| (?:-|all\b|build\b|test\b|check\b|clean\b))|ninja\b|cmake --build\b)/.test(sentence))
    return 'build';
}
// A request, in prose, to execute inside one particular environment: "in the .venv virtualenv",
// "using the conda env ml", "with ~/envs/ml/bin/python", "with poetry", "conda activate ml".
// "a"/"new"/"fresh" environments are yet to be made, and "the venv module" is code, not a place.
const ENV_NOUN = String.raw`(?:virtualenv|virtual env(?:ironment)?|\.venv[\w-]*|venv\d*|(?:conda|mamba|poetry|pipenv|uv|pixi|pyenv|python) env(?:ironment)?)`;
const ENV_REQUEST = new RegExp(
  [
    String.raw`\b(?:in|inside|within|with|using|use|via|from|under|through|activate|activating)\s+(?:(?:the|my|our|this|that|its|your|their)\s+)?(?:(?!(?:a|an|any|some|new|fresh|clean|another|temporary|temp|each|every)\b)[\w.'\x60"-]+\s+){0,2}${ENV_NOUN}(?![-\w/\\])(?!\s+(?:module|package|detection|picker|selector|code|logic|page|panel|feature|support|parser|helper|handling|setup|scripts?|commands?|flags?|options?|settings?|tests?|docs?|variables?|vars?|files?|directory|folder)\b)`,
    String.raw`\b(?:with|using|use|via)\s+(?:${PY_PATH}|${PY_QUOTED})(?![\w/\\-])`,
    String.raw`\b(?:with|using|via|through)\s+(?:uv|poetry|pipenv|pdm|hatch|pixi)(?:\s+run)?(?![-\w]|\.\w|\s+(?:installed|support|lock\w*|config\w*|files?|and pip)\b)`,
    String.raw`\b(?:conda|mamba|micromamba)\s+activate\s+\S+|[\\/](?:bin|scripts)[\\/]activate\b|\bworkon\s+\S+`,
  ].join('|'),
);
// Wording that steps out of an environment instead of into one.
const ENV_RELEASED =
  /\b(?:system|global|default) python\b|\b(?:without|outside(?: of)?|not (?:in|inside|with|using)|no|deactivate|don't (?:use|activate)|ignore) (?:the |a |an |any |my |that |this )?(?:[\w.-]+ )?(?:virtualenv|virtual env\w*|\.?venv[\w-]*|conda env\w*|conda|environment|env)\b/;
// Help flags and reported failures describe a command without requesting a run.
const COMMAND_INFO =
  /(?:^|\s)(?:-h|--help|--version)(?:\s|$)|\s(?:crashes|crashed|fails|failed|throws|exits|hangs|hung|is failing)\b/;
const COMMAND_ML = /\b(?:torchrun|accelerate launch|infer)\b/;
const CONTINUATION =
  /^(?:(?:ok(?:ay)?|yes|yep|sure|great|please|now|and|then|can you|could you|just)[,\s]+)*(?:(?:rerun|retry|repeat|redo|restart|resume|continue|proceed|go on|go ahead|keep going|carry on|same again|again|once more|one more time)\b|(?:run|do|try|execute|start|launch)\s+(?:it|that|this|those|them|the same(?: thing)?|again)\b)/;

const cpu = (workload: Workload, reason: string): ComputeIntent => ({
  demand: 'cpu',
  backend: 'any',
  minVramBytes: 0,
  workload,
  reason,
});

function normalize(prompt: string): string {
  return (
    String(prompt ?? '')
      .slice(0, computePromptLimit)
      .toLowerCase()
      .replace(/[‘’]/g, "'")
      // A command naming its target device is stronger evidence than a filename.
      .replace(/--(?:device|accelerator)(?:=|\s+)(cpu|cuda|rocm|mps|metal|gpu)\b/g, 'using $1')
      .replace(/\bbare[- ]metal\b/g, 'hardware')
      .replace(/\bdo not\b/g, "don't")
      .replace(/\bfine[- ]tun/g, 'finetun')
      .replace(/\bre-(?=run|train)/g, 're')
      .replace(/\b(?:kick off|spin up|fire up)\b/g, 'launch')
      .trim()
  );
}

// Sentences keep their terminator; "It needs ..." follow-ups attach to the sentence before.
function sentences(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.replace(/([.!?;])\s+/g, '$1\n').split('\n')) {
    const sentence = raw.trim();
    if (!sentence) continue;
    if (out.length && ATTACHED.test(sentence)) out[out.length - 1] += ` ${sentence}`;
    else out.push(sentence);
  }
  return out;
}

// The verb a clause opens with, or nothing when the clause is negated.
function head(clause: string): string | undefined {
  for (const raw of clause.split(/\s+/)) {
    const word = raw.replace(/^[^a-z0-9']+|[^a-z0-9']+$/g, '');
    if (!word) continue;
    if (NEGATION.has(word)) return undefined;
    if (!LEAD.has(word)) return word;
  }
  return undefined;
}

function nounWorkload(clause: string): Workload {
  let best: Workload = 'general';
  let at = Infinity;
  for (const [workload, pattern] of NOUNS) {
    const index = clause.search(pattern);
    if (index >= 0 && index < at) [best, at] = [workload, index];
  }
  return best;
}

// The workload a sentence asks to execute, or nothing when it executes nothing.
function executed(sentence: string): Workload | undefined {
  let found: Workload | undefined;
  for (const clause of sentence.replace(USE_TO, 'use $1,').split(CLAUSE)) {
    const verb = head(clause);
    if (!verb) continue;
    const workload =
      DIRECT.get(verb) ??
      (verb === 'render' || verb === 'bake'
        ? SCENE.test(clause)
          ? 'graphics'
          : undefined
        : GENERIC.has(verb)
          ? nounWorkload(clause)
          : undefined);
    if (!workload) continue;
    if (HEAVY.has(workload)) return workload;
    if (!found || found === 'general') found = workload;
  }
  return found;
}

// The workload a directly typed command runs, or nothing when the sentence is not a command.
function commandWorkload(sentence: string): Workload | undefined {
  if (!COMMAND.test(sentence) || COMMAND_INFO.test(sentence)) return undefined;
  const workload = nounWorkload(sentence);
  return workload === 'general' && COMMAND_ML.test(sentence) ? 'ml' : workload;
}

// What follows the launcher or interpreter of a command that names its Python environment, or
// nothing when the sentence is not one. A bare command only counts as the whole one-line prompt.
function pinnedCommand(sentence: string, bare: boolean): string | undefined {
  if (COMMAND_INFO.test(sentence)) return undefined;
  const match = PINNED_RUN.exec(sentence);
  if (!match || (!match[1] && !bare)) return undefined;
  return sentence.slice(PINNED_HEAD.exec(sentence)?.[0].length ?? 0);
}

function pinnedWorkload(rest: string): Workload {
  const workload = nounWorkload(rest);
  if (workload !== 'general') return workload;
  return COMMAND_ML.test(rest) ? 'ml' : PY_TEST_TOOL.test(rest) ? 'test' : 'general';
}

const hasFallback = (text: string) => FALLBACK.test(text) && !NO_FALLBACK.test(text);

function isCpuOnly(text: string): boolean {
  const positive = text.replace(NOT_CPU, ' ');
  if (!CPU_ONLY.test(positive)) return false;
  if (!hasFallback(text)) return true;
  // "prefer" or "if available" only softens a hard CPU-only instruction when the CPU is the
  // stated fallback or a GPU is asked for elsewhere ("use the GPU if available, else CPU only").
  const rest = positive.replace(CPU_HARD, ' ');
  return rest !== positive && !CPU_FALLBACK.test(text) && !GPU_USE.test(rest);
}
const isRemote = (text: string) => REMOTE.test(text) && !LOCAL.test(text);

function vramBytes(text: string): number {
  const match = VRAM_AFTER.exec(text) ?? VRAM_BEFORE.exec(text);
  if (!match) return 0;
  const bytes = Number(match[1]) * (match[2].startsWith('m') ? 1024 ** 2 : 1024 ** 3);
  return Number.isFinite(bytes) && bytes > 0 ? Math.min(Math.round(bytes), MAX_VRAM_BYTES) : 0;
}

function modifiers(text: string) {
  const named = BACKENDS.filter(([, pattern]) => pattern.test(text)).map(([backend]) => backend);
  const backend: Backend = named.length === 1 ? named[0] : 'any';
  const gpuOnly = GPU_ONLY.test(text);
  const vram = vramBytes(text);
  const reason = gpuOnly ? REASON.gpuOnly : named.length ? REASON.backend : vram ? REASON.vram : undefined;
  return { backend, vram, fallback: hasFallback(text), hard: reason };
}

function resolve(sentence: string, workload: Workload): ComputeIntent {
  if (isRemote(sentence)) return cpu(workload, REASON.remote);
  const m = modifiers(sentence);
  // A build, test or generic run only needs a GPU when told to use one; naming a backend is not enough.
  const directed = GPU_USE.test(sentence) || GPU_ONLY.test(sentence) || m.vram > 0;
  if (!HEAVY.has(workload) && !directed) return cpu(workload, REASON.general);
  return {
    demand: m.hard && !m.fallback ? 'require-gpu' : 'prefer-gpu',
    backend: m.backend,
    minVramBytes: m.vram,
    workload: workload === 'general' ? 'compute' : workload,
    reason: m.fallback ? REASON.fallback : (m.hard ?? REASON.workload),
  };
}

function classify(text: string): { intent: ComputeIntent; environmentPinned: boolean } {
  const cpuOnly = isCpuOnly(text);
  const pinnable = !ENV_RELEASED.test(text);
  let environmentPinned = false;
  // Only a one-line prompt that opens with a command is a request to run it; a command inside
  // pasted multi-line code or logs, after other words or in quotes is not.
  const oneLine = !text.includes('\n');
  let best: ComputeIntent | undefined;
  for (const [index, sentence] of sentences(text).entries()) {
    if (sentence.endsWith('?') && !REQUEST.test(sentence)) continue;
    const bare = index === 0 && oneLine;
    const rest = pinnedCommand(sentence, bare);
    const workload =
      rest !== undefined
        ? pinnedWorkload(rest)
        : ((bare ? (buildCommand(sentence) ?? commandWorkload(sentence)) : undefined) ?? executed(sentence));
    if (!workload) continue;
    // Only a sentence that executes something can pin the environment it executes in.
    if (pinnable && (rest !== undefined || ENV_REQUEST.test(sentence))) environmentPinned = true;
    const intent = cpuOnly ? cpu(workload, REASON.cpuOnly) : resolve(sentence, workload);
    if (
      !best ||
      RANK[intent.demand] > RANK[best.demand] ||
      (best.demand === intent.demand && best.workload === 'general' && intent.workload !== 'general')
    )
      best = intent;
  }
  return { intent: best ?? cpu('general', REASON.general), environmentPinned };
}

// A short follow-up ("run that again") keeps the previous intent, adjusted by anything it adds.
function continued(text: string, fresh: ComputeIntent, previous: ComputeIntent): ComputeIntent | undefined {
  if (text.split(/\s+/).length > CONTINUATION_WORDS || !CONTINUATION.test(text)) return undefined;
  // "Go ahead and explain the code" starts a new task.
  if (/\b(?:explain|document|describe|write|edit|fix|review|refactor|debug|update|summarize)\b/.test(text))
    return undefined;
  if (
    fresh.workload !== 'general' &&
    fresh.workload !== previous.workload &&
    !(fresh.workload === 'compute' && fresh.minVramBytes > 0)
  )
    return undefined;
  if (isCpuOnly(text)) return cpu(previous.workload, REASON.cpuOnly);
  if (isRemote(text)) return cpu(previous.workload, REASON.remote);
  const m = modifiers(text);
  const stronger = RANK[fresh.demand] > RANK[previous.demand] ? fresh : previous;
  const demand = m.fallback
    ? stronger.demand === 'cpu'
      ? 'cpu'
      : 'prefer-gpu'
    : m.hard
      ? 'require-gpu'
      : stronger.demand;
  const workload = previous.workload === 'general' ? stronger.workload : previous.workload;
  if (demand === 'cpu') return cpu(workload, REASON.continuation);
  return {
    demand,
    backend: m.backend !== 'any' ? m.backend : previous.backend,
    minVramBytes: m.vram || previous.minVramBytes,
    workload: workload === 'general' ? 'compute' : workload,
    reason: REASON.continuation,
  };
}

export function inferCompute(prompt: string, previous?: ComputeIntent): ComputeIntent {
  const text = normalize(prompt);
  const { intent: fresh, environmentPinned } = classify(text);
  const follow = previous && continued(text, fresh, previous);
  const intent = follow ?? fresh;
  const torch = /\b(?:pytorch|torchrun|torch)\b/.test(text) || (follow && previous?.torch);
  // A local dataset, local model or local build target is not by itself
  // a direction about *where* to run the task.
  const localOnly =
    isCpuOnly(text) ||
    /\b(?:locally|local[- ]only|on[- ]device only|(?:on|to|using) (?:this|my|the local) (?:device|machine|computer|laptop|desktop|pc|host)|(?:do not|don't|never) (?:send|offload|delegate|transfer|use (?:a )?(?:peer|worker|remote))|keep (?:it|this|that|the task) (?:here|local))\b/.test(
      text,
    ) ||
    (follow && previous?.localOnly);
  const pinned =
    /\b(?:(?:cuda|rocm|hip|gpu|mps):\d+|(?:gpu_device_ordinal|(?:cuda|hip|rocr)_visible_devices)\s*=)/.test(
      text,
    ) ||
    (follow && previous?.devicePinned);
  // A follow-up keeps the environment unless it steps out of it; a new task starts unpinned.
  const environment =
    environmentPinned || (follow && previous?.environmentPinned && !ENV_RELEASED.test(text));
  const systemPython = ENV_RELEASED.test(text) || (follow && previous?.systemPython && !environment);
  return {
    ...intent,
    ...(systemPython && { systemPython: true as const }),
    ...(localOnly && { localOnly: true as const }),
    ...(torch && { torch: true as const }),
    ...(pinned && { devicePinned: true as const }),
    ...(environment && { environmentPinned: true as const }),
  };
}
