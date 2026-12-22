import { Injectable } from '@nestjs/common';

@Injectable()
export class HookLog {
  readonly entries: string[] = [];

  add(entry: string) {
    this.entries.push(entry);
  }
}
