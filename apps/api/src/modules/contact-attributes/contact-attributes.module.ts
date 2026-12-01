import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ContactAttributesController } from './contact-attributes.controller';

@Module({ imports: [AuthModule], controllers: [ContactAttributesController] })
export class ContactAttributesModule {}
