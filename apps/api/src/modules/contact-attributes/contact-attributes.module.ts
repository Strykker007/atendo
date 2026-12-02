import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ContactAttributesController } from './contact-attributes.controller';
import { ContactAttributesService } from './contact-attributes.service';

@Module({ imports: [AuthModule], controllers: [ContactAttributesController], providers: [ContactAttributesService] })
export class ContactAttributesModule {}
