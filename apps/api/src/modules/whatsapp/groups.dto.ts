import { IsBoolean, IsOptional, IsUUID } from 'class-validator';

export class SyncGroupsDto {
  @IsUUID() numberId: string;
}

export class AuthorizeGroupDto {
  @IsBoolean() authorized: boolean;
}

export class InboxGroupDto {
  @IsBoolean() inbox: boolean;
}

export class ListGroupsQuery {
  @IsOptional() @IsUUID() numberId?: string;
}
