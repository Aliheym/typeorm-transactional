import { Field, ObjectType } from '@nestjs/graphql';
import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

@ObjectType()
@Entity()
export class Visit {
  @PrimaryGeneratedColumn()
  id!: number;

  @Field(() => String)
  @Column('text')
  page!: string;

  @Column('integer')
  siteId!: number;
}
