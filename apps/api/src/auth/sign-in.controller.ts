import {
  Body, Controller, Header, HttpCode, Post, Req, Res,
  UnauthorizedException,
} from '@nestjs/common';
import {
  ApiAcceptedResponse, ApiBadRequestResponse, ApiForbiddenResponse, ApiHeader, ApiOkResponse, ApiServiceUnavailableResponse,
  ApiTags, ApiTooManyRequestsResponse, ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { ApiErrorDto } from '../common/api/api-error';
import { PrismaService } from '../prisma/prisma.service';
import { APP_CLIENT_HEADER, APP_CLIENT_VALUE } from './access-token';
import { accessCookieOpts, sessionBody, wantsBodyTokens } from './auth-response';
import { clientLabel, lockSessionOwner, TRUST_DURATION } from './session-info';
import { firstCodes } from './recovery-codes';
import { deviceCookie, deviceHash, LoginIdentityService } from './login-identity.service';
import { AuthService, requiresCode } from './auth.service';
import { EmailCodesService, secretToken } from './email-codes.service';
import { ChallengeDto, ResendSignInDto, SignInChallengeDto, SignInDto, SignInSessionDto, VerifySignInDto } from './email-login.dto';

import { attemptClient, beginAttempt, clearAttempt } from './attempt-client';

@ApiTags('auth')
@ApiHeader({ name: APP_CLIENT_HEADER, required: false, schema: { type: 'string', enum: [APP_CLIENT_VALUE] } })
@ApiBadRequestResponse({ type: ApiErrorDto })
@ApiTooManyRequestsResponse({ type: ApiErrorDto })
@ApiServiceUnavailableResponse({ type: ApiErrorDto })
@Controller('v1/auth/sign-in')
export class SignInController {
  constructor(
    private readonly auth: AuthService,
    private readonly codes: EmailCodesService,
    private readonly identities: LoginIdentityService,
    private readonly db: PrismaService,
  ) {}

  @Post('start')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ type: SignInSessionDto })
  @ApiAcceptedResponse({ type: SignInChallengeDto })
  @ApiForbiddenResponse({ type: ApiErrorDto, description: 'EMAIL_VERIFICATION_REQUIRED до подтверждения регистрации.' })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async start(@Body() body: SignInDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const app = wantsBodyTokens(req);
    const principal = await this.auth.checkCredentials(body.login, body.password, body.staffOnly);
    if (!requiresCode(principal)) return sessionBody(res, await this.auth.open(principal, { clientLabel: clientLabel(req) }), app);

    const { canTrust, ...identity } = await this.identities.identity(principal);
    const token = app ? body.deviceToken : req.cookies?.[deviceCookie(identity.subject)];
    if (canTrust && token) {
      const session = await this.db.$transaction(async tx => {
        await lockSessionOwner(tx, identity.subject);
        const trusted = await tx.trustedDevice.findUnique({
          where: {
            secretHash: deviceHash(req, token), subject: identity.subject,
            credential: identity.credential, expiresAt: { gt: new Date(Date.now()) },
          },
        });
        if (!trusted) return;
        return this.auth.open(principal, {
          clientLabel: clientLabel(req), deviceId: trusted.id, verifiedUntil: trusted.expiresAt,
        }, tx);
      });
      if (session) return sessionBody(res, session, app);
    }
    const attempt = beginAttempt(req);
    const pending = await this.codes.issue({
      ...identity, purpose: 'login', client: attempt.client,
      details: { staffOnly: !!body.staffOnly },
    });
    res.status(202);
    return { ...pending, canTrust, ...attempt.bind(res) };
  }

  @Post('resend')
  @HttpCode(202)
  @Header('Cache-Control', 'private, no-store')
  @ApiAcceptedResponse({ type: ChallengeDto })
  resend(@Body() body: ResendSignInDto, @Req() req: Request) {
    return this.codes.resend(body.challengeId, attemptClient(req, body.clientKey), 'login');
  }

  @Post('verify')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ type: SignInSessionDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async verify(@Body() body: VerifySignInDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const client = attemptClient(req, body.clientKey);
    const app = wantsBodyTokens(req);
    const label = clientLabel(req);
    const { result, subject, deviceToken, recoveryCodes } = await this.codes.consumeWith(
      body.challengeId, body.code, client, 'login', async (tx, challenge) => {
        const principal = await this.identities.read(challenge.subject, tx);
        if (!requiresCode(principal) ||
            ((challenge.details as { staffOnly: boolean }).staffOnly && principal.kind !== 'staff')) {
          throw new UnauthorizedException('Повторите вход');
        }
        const identity = await this.identities.identity(principal, tx);
        if (challenge.credential !== identity.credential || challenge.email !== identity.email) {
          throw new UnauthorizedException('Данные изменились. Повторите вход');
        }
        const verifiedUntil = new Date(Date.now() + TRUST_DURATION);
        const deviceToken = body.trust && identity.canTrust ? secretToken() : undefined;
        const device = deviceToken && await tx.trustedDevice.create({ data: {
          subject: identity.subject, credential: identity.credential, clientLabel: label,
          secretHash: deviceHash(req, deviceToken), expiresAt: verifiedUntil,
        } });
        const result = await this.auth.open(principal, { clientLabel: label, verifiedUntil, deviceId: device?.id }, tx);
        const recoveryCodes = principal.kind === 'account' ? await firstCodes(tx, principal.record) : undefined;
        return { result, subject: identity.subject, deviceToken, recoveryCodes };
      },
    );
    if (!app) {
      clearAttempt(res);
      if (deviceToken) res.cookie(deviceCookie(subject), deviceToken, { ...accessCookieOpts(), maxAge: TRUST_DURATION });
    }
    return { ...sessionBody(res, result, app), recoveryCodes, ...(app && deviceToken && { deviceToken }) };
  }
}
