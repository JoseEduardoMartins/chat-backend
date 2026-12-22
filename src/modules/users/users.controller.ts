import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AuthUser, JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { SearchUserDto } from './dto/search-user.dto';
import { UsersService } from './users.service';

@ApiTags('User')
@ApiSecurity('token')
@UseGuards(JwtAuthGuard)
@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @ApiOperation({ description: 'Busca usuários para iniciar uma conversa.' })
  @Get()
  search(@CurrentUser() user: AuthUser, @Query() query: SearchUserDto) {
    return this.usersService.search(query.search, user.id);
  }
}
