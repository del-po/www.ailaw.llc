import { Service } from '@angular/core';
import { ChatService } from './chat.service';
import { DOORS } from './doors';

// The lawyer's AI Legal Assistant: the same conversations and streaming as
// the website chat, through the lawyer door (lawyer instructions and tools).
// Case chats are separate: one thread per assignment, in its workspace.
@Service()
export class LawyerChatService extends ChatService {
  protected override readonly door = DOORS.lawyer;
}
