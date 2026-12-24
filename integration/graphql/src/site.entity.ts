import { Field, ObjectType } from '@nestjs/graphql';
import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

@ObjectType()
@Entity()
export class Site {
  @PrimaryGeneratedColumn()
  id!: number;

  @Field(() => String)
  @Column('text', { unique: true })
  name!: string;
}
