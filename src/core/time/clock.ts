import { Injectable } from '@nestjs/common';

/** The current time, injectable so that tests can move it (for example across a grace window). */
@Injectable()
export class Clock {
  now(): Date {
    return new Date();
  }
}
