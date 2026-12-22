import { Injectable, Scope } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import DataLoader from 'dataloader';
import { In, type Repository } from 'typeorm';

import { Site } from './site.entity';

@Injectable({ scope: Scope.REQUEST })
export class SiteLoader extends DataLoader<number, Site> {
  constructor(@InjectRepository(Site) sites: Repository<Site>) {
    super(async (ids) => {
      const found = await sites.findBy({ id: In([...ids]) });
      const siteById = new Map(found.map((site) => [site.id, site]));

      return ids.map((id) => siteById.get(id) ?? new Error(`no site ${id}`));
    });
  }
}
