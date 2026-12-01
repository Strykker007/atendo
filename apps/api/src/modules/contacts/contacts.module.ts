import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ContactsIoService } from './contacts.service';
import { ContactsIoController } from './contacts.controller';

@Module({
  imports: [AuthModule],
  controllers: [ContactsIoController],
  providers: [ContactsIoService],
})
export class ContactsModule {}
