import { Controller, Post, Get, Delete, Req, Res, UseGuards, HttpCode, Logger, Body } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Request, Response } from 'express';
import { McpServerService } from './mcp-server.service';
import { AuthGuard } from '@nestjs/passport';
import { AuthedRequest } from '../auth/guards/authed-request.interface';

@ApiExcludeController()
@Controller('mcp')
export class McpController {
  private readonly logger = new Logger(McpController.name);

  constructor(private readonly mcpServerService: McpServerService) {}

  @Post()
  @HttpCode(200)
  async handlePost(@Req() req: Request, @Res() res: Response): Promise<void> {
    await this.mcpServerService.handleRequest(req, res);
  }

  @Get()
  async handleGet(@Req() req: Request, @Res() res: Response): Promise<void> {
    await this.mcpServerService.handleRequest(req, res);
  }

  @Delete()
  async handleDelete(@Req() req: Request, @Res() res: Response): Promise<void> {
    await this.mcpServerService.handleRequest(req, res);
  }
}
