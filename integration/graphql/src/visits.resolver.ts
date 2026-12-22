import { Inject } from '@nestjs/common';
import { Args, Int, Mutation, Parent, Query, ResolveField, Resolver } from '@nestjs/graphql';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { afterCommit, afterRollback, Transactional } from 'typeorm-transactional';

import { HookLog } from './hook-log';
import { Site } from './site.entity';
import { SiteLoader } from './site-loader';
import { Visit } from './visit.entity';

@Resolver(() => Visit)
export class VisitsResolver {
  constructor(
    @InjectRepository(Visit) private readonly visits: Repository<Visit>,
    @InjectRepository(Site) private readonly sites: Repository<Site>,
    @Inject(SiteLoader) private readonly siteLoader: SiteLoader,
    @Inject(HookLog) private readonly hookLog: HookLog,
  ) {}

  @Query(() => [Visit], { name: 'visits' })
  list() {
    return this.visits.find({ order: { page: 'ASC' } });
  }

  @ResolveField(() => Site)
  site(@Parent() { siteId }: Visit) {
    return this.siteLoader.load(siteId);
  }

  @Transactional()
  @Mutation(() => Visit)
  async recordVisit(
    @Args('page', { type: () => String }) page: string,
    @Args('site', { type: () => String }) siteName: string,
  ) {
    afterCommit(() => this.hookLog.entries.push(`committed ${page}`));
    afterRollback(() => this.hookLog.entries.push(`rolled back ${page}`));
    const site = await this.sites.save({ name: siteName });

    return this.visits.save({ page, siteId: site.id });
  }

  @Transactional()
  @Mutation(() => Visit)
  async recordVisitThenFail(
    @Args('page', { type: () => String }) page: string,
    @Args('site', { type: () => String }) siteName: string,
  ): Promise<Visit> {
    await this.recordVisit(page, siteName);

    throw new Error(`failed after recording ${page}`);
  }

  @Transactional()
  @Mutation(() => Int)
  async countLoadedNewSites(
    @Args('names', { type: () => [String] }) names: string[],
  ): Promise<number> {
    const saved = await this.sites.save(names.map((name) => ({ name })));
    const loaded = await Promise.all(saved.map(({ id }) => this.siteLoader.load(id)));

    return loaded.length;
  }
}
