import { Service, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom, map } from 'rxjs';
import { AuthService } from './auth.service';
import { DOORS, DoorResult } from './doors';

// AI Law's channels (functions/core/communications.js)
export interface Channel {
  key: string;
  label: string;
  texts: boolean;
  documents: boolean;
  required: boolean;
  enabled: boolean;
}

// A person's own channels
export interface MyChannels {
  email: string;
  telegram: { username: string; connectedAt: string } | null;
  channels: Channel[];
}

type Side = keyof typeof DOORS;

// Each person's channels (client, lawyer or admin: the door they came in
// by), and the admin's on/off switches
@Service()
export class CommunicationsService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);

  mine(side: Side = 'client'): Promise<MyChannels> {
    return this.call(side, 'communications:get');
  }

  // A one-time link to the AI Law bot; the person presses Start there
  telegramLink(side: Side = 'client'): Promise<{ url: string; minutes: number }> {
    return this.call(side, 'communications:telegram:link');
  }

  telegramUnlink(side: Side = 'client'): Promise<MyChannels> {
    return this.call(side, 'communications:telegram:unlink');
  }

  // Admin: the channels, each on or off
  settings(): Promise<Channel[]> {
    return this.call('admin', 'communications:settings:get');
  }

  saveSettings(channels: Record<string, boolean>): Promise<Channel[]> {
    return this.call('admin', 'communications:settings:set', { channels });
  }

  private async call<T>(side: Side, action: string, data: object = {}): Promise<T> {
    const body = { action, idToken: await this.auth.idToken(), data };
    return firstValueFrom(
      this.http.post<DoorResult<T>>(DOORS[side], body).pipe(
        map((result) => {
          if (!result.ok) throw new Error(result.error);
          return result.data;
        }),
      ),
    );
  }
}
