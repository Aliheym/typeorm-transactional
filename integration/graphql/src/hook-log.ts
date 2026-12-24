import { Injectable } from '@nestjs/common';

@Injectable()
export class HookLog {
  readonly entries: string[] = [];
}
