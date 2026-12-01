import { IsBoolean, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';


export class ConnectDto {
  @IsString() @MinLength(20) @MaxLength(400) apiKey: string;
  @IsOptional() @IsBoolean() sandbox?: boolean;
}
