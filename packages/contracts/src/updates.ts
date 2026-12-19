import type { ArcadeFrame } from '../../extensions/src/popout.ts';

// Only presentation data crosses the isolated desktop bridge.
export type UpdatePhase =
  | 'current'
  | 'checking'
  | 'error'
  | 'available'
  | 'downloading'
  | 'waiting'
  | 'ready'
  | 'installing'
  | 'manual';
export type UpdateState = {
  phase: UpdatePhase;
  build: number;
  justUpdated?: boolean;
  providers?: string;
  next?: number;
  version?: string;
  nextVersion?: string;
  progress?: number;
  detail?: string;
};
export type UpdateAction = 'status' | 'check' | 'download' | 'install' | 'help';
export type DesktopSettings = { keepRunning: boolean; notifications: boolean };
export type ArcadeAction = 'ready' | 'closed' | { review: number };
export interface ArcadeReceiver {
  prepareRawMouse?(): Promise<boolean>;
  confineMouse?(): Promise<boolean>;
  onFrame(listener: (value: ArcadeFrame) => void): () => void;
  review(revision: number): void;
  close(): void;
}
export interface DesktopBridge {
  /** The computer this page shows. Pages of another computer can't reach this PC's folders. */
  computer?: string;
  computers?: {
    list(): Promise<import('./computers').Computers>;
    act(request: import('./computers').ComputerRequest): Promise<import('./computers').ComputerReply>;
    onChange(listener: (value: import('./computers').Computers) => void): () => void;
    /** Chooses where a new chat runs and starts it there, unless that is this page. */
    start?(request: import('./placement').StartRequest): Promise<import('./placement').StartReply>;
    /**
     * Moves a chat to another computer. Answers once the move has begun or was
     * refused. Progress arrives through `onChange`. When the window still shows the
     * chat at the end, the desktop opens it on the other computer.
     */
    move?(request: import('./moves').MoveRequest): Promise<import('./computers').ComputerReply>;
    /** Every computer's projects. Live where connected, otherwise as last seen. Absent in older builds. */
    projects?(): Promise<import('./computer-projects').ComputerProjectList[]>;
  };
  arcade?: {
    prepareRawMouse?(): Promise<boolean>;
    confineMouse?(): Promise<boolean>;
    open(): Promise<boolean>;
    publish(value: ArcadeFrame): void;
    close(): void;
    onAction(listener: (value: ArcadeAction) => void): () => void;
  };
  // Only a dirty flag crosses to the main process, never draft text.
  draftsChanged?(dirty: boolean): void;
  terminal?(): void;
  closeBrowser?(): void;
  terminalShortcut?(keys: string[]): void;
  background?(next?: DesktopSettings): Promise<DesktopSettings>;
  customTitle?: boolean;
  appearance?(dark: boolean): void;
  projects(accountId?: string): Promise<import('./projects').ProjectChoices>;
  searchFolders(query: string): Promise<import('./projects').LocalFolder[]>;
  suggestProject(query: string, account: string): Promise<import('./projects').ProjectSuggestion | undefined>;
  cancelSuggestion(): void;
  onFolderReady?(listener: (name: string) => void): () => void;
  openProject(
    request: import('./projects').ProjectRequest,
    moveChat?: string,
  ): Promise<string | { current: true } | undefined>;
  // Absent in older desktop builds, which only list the open project.
  projectThreads?(): Promise<import('./projects').ProjectThreads>;
  /** Returns why the thread has to stay, or null once it moved. */
  moveThread?(thread: string, project: string): Promise<string | null>;
  onOpenProject(listener: () => void): () => void;
  forgetMicrophone?(): Promise<void>;
  update?(action: UpdateAction, expectedBuild?: number, scrollTop?: number): Promise<UpdateState>;
}
