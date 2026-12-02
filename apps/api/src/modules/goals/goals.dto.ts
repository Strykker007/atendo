import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsInt, IsNumber, IsOptional, IsString, Max, MaxLength, Min, ValidateNested } from 'class-validator';


class GoalTargetDto {
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(999_999_999) revenueTarget?: number | null;
  @IsOptional() @IsInt() @Min(0) @Max(1_000_000) wonTarget?: number | null;
}

class UserGoalDto extends GoalTargetDto {
  @IsString() @MaxLength(40) userId: string;
}

export class SaveGoalsDto {
  /** meta padrão (atendentes sem meta própria); nulo/ausente = sem padrão */
  @IsOptional() @ValidateNested() @Type(() => GoalTargetDto) default?: GoalTargetDto | null;
  @IsArray() @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => UserGoalDto) goals: UserGoalDto[];
}
