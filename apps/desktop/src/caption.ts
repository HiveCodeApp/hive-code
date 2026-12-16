import type { BrowserWindow, IpcMainEvent, WebContents } from 'electron';

export const captionWidth = 144;
export const captionHeight = 48;

export type CaptionState = {
  dark: boolean;
  maximized: boolean;
  focused: boolean;
};

export function captionAction(
  win: Pick<BrowserWindow, 'minimize' | 'maximize' | 'unmaximize' | 'isMaximized' | 'close'>,
  contents: WebContents,
  page: string,
  event: Pick<IpcMainEvent, 'sender' | 'senderFrame'>,
  action: unknown,
) {
  if (
    event.sender !== contents ||
    !event.senderFrame ||
    event.senderFrame !== contents.mainFrame ||
    event.senderFrame.url !== page
  )
    return;
  if (action === 'minimize') win.minimize();
  if (action === 'maximize') {
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
  }
  // The owner's close handler decides whether to quit, prompt, hide or veto.
  if (action === 'close') win.close();
}
