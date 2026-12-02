import { ContactAttributeType } from '@prisma/client';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsEnum, IsString, MaxLength, ValidateNested } from 'class-validator';


export class AttributeDto {
  @IsString() @MaxLength(60) label: string;
  @IsEnum(ContactAttributeType) type: ContactAttributeType;
  @IsString() @MaxLength(1000) value: string;
}

export class AttributesDto {
  @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => AttributeDto) items: AttributeDto[];
}
