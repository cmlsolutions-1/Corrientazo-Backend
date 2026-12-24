import type { NestExpressApplication } from '@nestjs/platform-express'
import request from 'supertest'
import { createTestApp, type TestApp, tokenFromLink } from './support/test-app.js'

const PASSWORD = 'Demo123!'

describe('Identidad y acceso (e2e)', () => {
  let testApp: TestApp
  let app: NestExpressApplication
  let sequence = 0

  const http = () => request(app.getHttpServer())
  const sql = <T = unknown>(query: string, params: unknown[] = []) =>
    testApp.database.dataSource.query<T>(query, params)
  const uniqueEmail = (prefix = 'cliente') => `${prefix}.${++sequence}@example.com`

  async function register(email = uniqueEmail(), fullName = 'Camila Ramírez') {
    const response = await http()
      .post('/v1/auth/register')
      .send({ email, fullName, password: PASSWORD })
      .expect(201)
    return response.body as {
      accessToken: string
      refreshToken: string
      user: { id: string; email: string; role: string }
    }
  }

  async function createSuperadmin() {
    const session = await register(uniqueEmail('admin'), 'Santiago Admin')
    await sql(`UPDATE app_user SET role = 'SUPERADMIN' WHERE id = $1`, [session.user.id])
    return session
  }

  beforeAll(async () => {
    testApp = await createTestApp()
    app = testApp.app
  })

  afterAll(async () => {
    await testApp?.close()
  })

  describe('POST /v1/auth/register', () => {
    it('crea un cliente y abre sesión', async () => {
      const email = uniqueEmail()
      const session = await register(email)
      expect(session).toMatchObject({
        accessToken: expect.any(String),
        refreshToken: expect.any(String),
        expiresIn: 900,
        user: { email, fullName: 'Camila Ramírez', role: 'CUSTOMER', active: true },
      })
      expect(JSON.stringify(session)).not.toMatch(/password|argon2/i)
      const [row] = await sql<Array<{ password_hash: string }>>(
        'SELECT password_hash FROM app_user WHERE id = $1',
        [session.user.id],
      )
      expect(row.password_hash).toMatch(/^\$argon2id\$/)
    })

    it('rechaza un correo ya registrado, sin importar mayúsculas', async () => {
      const email = uniqueEmail()
      await register(email)
      const response = await http()
        .post('/v1/auth/register')
        .send({ email: email.toUpperCase(), fullName: 'Otra Persona', password: PASSWORD })
        .expect(409)
      expect(response.body).toEqual({
        statusCode: 409,
        code: 'EMAIL_TAKEN',
        message: 'Este correo ya está registrado.',
      })
    })

    it('no permite elegir el rol (RN-01)', async () => {
      const response = await http()
        .post('/v1/auth/register')
        .send({ email: uniqueEmail(), fullName: 'Intruso', password: PASSWORD, role: 'SUPERADMIN' })
        .expect(400)
      expect(response.body).toMatchObject({
        code: 'VALIDATION_ERROR',
        details: [{ field: 'role', messages: ['El campo role no está permitido.'] }],
      })
    })

    it('valida nombre, correo y contraseña con mensajes en español', async () => {
      const response = await http()
        .post('/v1/auth/register')
        .send({ email: 'sin-arroba', fullName: ' ab ', password: 'corta' })
        .expect(400)
      expect(response.body).toMatchObject({
        statusCode: 400,
        code: 'VALIDATION_ERROR',
        message: 'Los datos enviados no son válidos.',
      })
      expect(response.body.details).toEqual(
        expect.arrayContaining([
          { field: 'email', messages: expect.arrayContaining(['Ingresa un correo válido.']) },
          {
            field: 'fullName',
            messages: ['Ingresa un nombre completo de al menos 3 caracteres.'],
          },
          { field: 'password', messages: ['La contraseña debe tener al menos 8 caracteres.'] },
        ]),
      )
    })
  })

  describe('POST /v1/auth/login', () => {
    it('inicia sesión y registra last_login_at', async () => {
      const email = uniqueEmail()
      await register(email)
      await sql('UPDATE app_user SET last_login_at = NULL WHERE email = $1', [email])
      const response = await http()
        .post('/v1/auth/login')
        .send({ email: ` ${email.toUpperCase()} `, password: PASSWORD })
        .expect(200)
      expect(response.body.user.email).toBe(email)
      expect(response.body.user.lastLoginAt).toEqual(expect.any(String))
    })

    it.each([
      ['contraseña incorrecta', 'existente', 'Incorrecta123'],
      ['correo inexistente', 'nadie', PASSWORD],
    ])('responde lo mismo ante %s', async (_case, who, password) => {
      const email = uniqueEmail()
      if (who === 'existente') await register(email)
      const response = await http()
        .post('/v1/auth/login')
        .send({ email: who === 'existente' ? email : 'nadie@example.com', password })
        .expect(401)
      expect(response.body).toEqual({
        statusCode: 401,
        code: 'INVALID_CREDENTIALS',
        message: 'Correo o contraseña incorrectos.',
      })
    })

    it('bloquea una cuenta inactiva (RN-02), también para los tokens ya emitidos', async () => {
      const email = uniqueEmail()
      const session = await register(email)
      await sql('UPDATE app_user SET active = false WHERE email = $1', [email])

      const login = await http()
        .post('/v1/auth/login')
        .send({ email, password: PASSWORD })
        .expect(403)
      expect(login.body).toEqual({
        statusCode: 403,
        code: 'ACCOUNT_INACTIVE',
        message: 'Esta cuenta está inactiva. Contacta a soporte.',
      })
      // Con la clave equivocada no se revela que la cuenta existe e está inactiva.
      await http().post('/v1/auth/login').send({ email, password: 'Incorrecta123' }).expect(401)

      const me = await http()
        .get('/v1/me')
        .auth(session.accessToken, { type: 'bearer' })
        .expect(403)
      expect(me.body.code).toBe('ACCOUNT_INACTIVE')
      const refresh = await http()
        .post('/v1/auth/refresh')
        .send({ refreshToken: session.refreshToken })
        .expect(403)
      expect(refresh.body.code).toBe('ACCOUNT_INACTIVE')
    })

    it('un cliente creado con Google no puede entrar con contraseña', async () => {
      const email = uniqueEmail()
      await sql(
        `INSERT INTO app_user (email, full_name, role) VALUES ($1, 'Solo Google', 'CUSTOMER')`,
        [email],
      )
      await http().post('/v1/auth/login').send({ email, password: PASSWORD }).expect(401)
    })
  })

  describe('GET y PATCH /v1/me', () => {
    it('exige autenticación', async () => {
      const response = await http().get('/v1/me').expect(401)
      expect(response.body).toEqual({
        statusCode: 401,
        code: 'UNAUTHENTICATED',
        message: 'Debes iniciar sesión.',
      })
      await http().get('/v1/me').auth('no-es-un-jwt', { type: 'bearer' }).expect(401)
    })

    it('devuelve la cuenta propia', async () => {
      const session = await register()
      const response = await http()
        .get('/v1/me')
        .auth(session.accessToken, { type: 'bearer' })
        .expect(200)
      expect(response.body).toMatchObject({ id: session.user.id, role: 'CUSTOMER' })
    })

    it('actualiza nombre y correo, y respeta la unicidad del correo', async () => {
      const other = await register()
      const session = await register()
      const newEmail = uniqueEmail('nuevo')
      const updated = await http()
        .patch('/v1/me')
        .auth(session.accessToken, { type: 'bearer' })
        .send({ fullName: '  Camila R.  ', email: newEmail.toUpperCase() })
        .expect(200)
      expect(updated.body).toMatchObject({ fullName: 'Camila R.', email: newEmail })

      const taken = await http()
        .patch('/v1/me')
        .auth(session.accessToken, { type: 'bearer' })
        .send({ email: other.user.email })
        .expect(409)
      expect(taken.body).toEqual({
        statusCode: 409,
        code: 'EMAIL_TAKEN',
        message: 'Este correo ya pertenece a otra cuenta.',
      })

      await http()
        .patch('/v1/me')
        .auth(session.accessToken, { type: 'bearer' })
        .send({ role: 'SUPERADMIN' })
        .expect(400)
    })
  })

  describe('refresh y logout', () => {
    it('rota el refresh token y detecta la reutilización de uno revocado', async () => {
      const session = await register()
      const rotated = await http()
        .post('/v1/auth/refresh')
        .send({ refreshToken: session.refreshToken })
        .expect(200)
      const next = rotated.body as { accessToken: string; refreshToken: string }
      expect(next.refreshToken).not.toBe(session.refreshToken)
      await http().get('/v1/me').auth(next.accessToken, { type: 'bearer' }).expect(200)

      // Reutilizar el token ya rotado: se rechaza y se revocan todas las sesiones del usuario.
      const reused = await http()
        .post('/v1/auth/refresh')
        .send({ refreshToken: session.refreshToken })
        .expect(401)
      expect(reused.body).toEqual({
        statusCode: 401,
        code: 'INVALID_REFRESH_TOKEN',
        message: 'La sesión expiró. Inicia sesión de nuevo.',
      })
      await http().post('/v1/auth/refresh').send({ refreshToken: next.refreshToken }).expect(401)
    })

    it('dos renovaciones simultáneas del mismo token: solo una gana', async () => {
      const session = await register()
      const results = await Promise.all(
        [1, 2].map(() =>
          http().post('/v1/auth/refresh').send({ refreshToken: session.refreshToken }),
        ),
      )
      expect(results.map((r) => r.status).sort()).toEqual([200, 401])
    })

    it('rechaza un refresh token desconocido o vencido', async () => {
      await http().post('/v1/auth/refresh').send({ refreshToken: 'desconocido' }).expect(401)
      const session = await register()
      await sql(
        `UPDATE auth_refresh_token SET expires_at = now() - interval '1 second' WHERE user_id = $1`,
        [session.user.id],
      )
      await http().post('/v1/auth/refresh').send({ refreshToken: session.refreshToken }).expect(401)
    })

    it('logout revoca el refresh token y es idempotente', async () => {
      const session = await register()
      await http()
        .post('/v1/auth/logout')
        .auth(session.accessToken, { type: 'bearer' })
        .send({ refreshToken: session.refreshToken })
        .expect(204)
      await http()
        .post('/v1/auth/logout')
        .auth(session.accessToken, { type: 'bearer' })
        .send({ refreshToken: session.refreshToken })
        .expect(204)
      await http().post('/v1/auth/refresh').send({ refreshToken: session.refreshToken }).expect(401)
    })

    it('logout no revoca sesiones de otro usuario', async () => {
      const victim = await register()
      const attacker = await register()
      await http()
        .post('/v1/auth/logout')
        .auth(attacker.accessToken, { type: 'bearer' })
        .send({ refreshToken: victim.refreshToken })
        .expect(204)
      await http().post('/v1/auth/refresh').send({ refreshToken: victim.refreshToken }).expect(200)
    })
  })

  describe('recuperación de contraseña', () => {
    const FORGOT_MESSAGE =
      'Si el correo está registrado, te enviaremos un enlace para restablecer la contraseña.'

    it('no revela si el correo existe', async () => {
      const before = testApp.mail.resets.length
      const response = await http()
        .post('/v1/auth/password/forgot')
        .send({ email: 'nadie@example.com' })
        .expect(202)
      expect(response.body).toEqual({ message: FORGOT_MESSAGE })
      expect(testApp.mail.resets).toHaveLength(before)
    })

    it('restablece con un token de un solo uso y cierra las sesiones', async () => {
      const email = uniqueEmail()
      const session = await register(email)
      const forgot = await http().post('/v1/auth/password/forgot').send({ email }).expect(202)
      expect(forgot.body).toEqual({ message: FORGOT_MESSAGE })

      const mail = testApp.mail.resets.at(-1)!
      expect(mail.to).toBe(email)
      expect(mail.link).toMatch(/^http:\/\/localhost:3000\/restablecer-contrasena\?token=/)
      const token = tokenFromLink(mail.link)
      const [stored] = await sql<Array<{ token_hash: string }>>(
        'SELECT token_hash FROM password_reset_token WHERE user_id = $1',
        [session.user.id],
      )
      expect(stored.token_hash).not.toContain(token)

      await http()
        .post('/v1/auth/password/reset')
        .send({ token, password: 'NuevaClave123' })
        .expect(204)
      await http().post('/v1/auth/login').send({ email, password: PASSWORD }).expect(401)
      await http().post('/v1/auth/login').send({ email, password: 'NuevaClave123' }).expect(200)
      await http().post('/v1/auth/refresh').send({ refreshToken: session.refreshToken }).expect(401)

      const reused = await http()
        .post('/v1/auth/password/reset')
        .send({ token, password: 'OtraClave123' })
        .expect(400)
      expect(reused.body).toEqual({
        statusCode: 400,
        code: 'RESET_TOKEN_INVALID',
        message: 'El enlace no es válido o ya expiró. Solicita uno nuevo.',
      })
    })

    it('rechaza un token vencido', async () => {
      const email = uniqueEmail()
      await register(email)
      await http().post('/v1/auth/password/forgot').send({ email }).expect(202)
      const token = tokenFromLink(testApp.mail.resets.at(-1)!.link)
      await sql(
        `UPDATE password_reset_token SET expires_at = now() - interval '1 second'
         WHERE user_id = (SELECT id FROM app_user WHERE email = $1)`,
        [email],
      )
      const response = await http()
        .post('/v1/auth/password/reset')
        .send({ token, password: 'NuevaClave123' })
        .expect(400)
      expect(response.body.code).toBe('RESET_TOKEN_INVALID')
    })

    it('usar un enlace invalida los demás enlaces pendientes del usuario', async () => {
      const email = uniqueEmail()
      await register(email)
      await http().post('/v1/auth/password/forgot').send({ email }).expect(202)
      const first = tokenFromLink(testApp.mail.resets.at(-1)!.link)
      await http().post('/v1/auth/password/forgot').send({ email }).expect(202)
      const second = tokenFromLink(testApp.mail.resets.at(-1)!.link)
      await http()
        .post('/v1/auth/password/reset')
        .send({ token: second, password: 'Clave12345' })
        .expect(204)
      await http()
        .post('/v1/auth/password/reset')
        .send({ token: first, password: 'Clave12345' })
        .expect(400)
    })
  })

  describe('POST /v1/auth/google', () => {
    const profile = (subject: string, email: string, extra = {}) => ({
      subject,
      email,
      emailVerified: true,
      name: 'Laura Gómez',
      picture: 'https://example.com/foto.png',
      ...extra,
    })

    it('crea una cuenta de cliente sin contraseña y luego la reconoce por subject', async () => {
      const email = uniqueEmail('google')
      testApp.google.profiles.set('nuevo', profile('sub-nuevo', email))
      const first = await http()
        .post('/v1/auth/google')
        .send({ credential: 'google:nuevo' })
        .expect(200)
      expect(first.body).toMatchObject({
        created: true,
        user: {
          email,
          role: 'CUSTOMER',
          fullName: 'Laura Gómez',
          avatarUrl: 'https://example.com/foto.png',
        },
      })
      const [row] = await sql<Array<{ password_hash: string | null }>>(
        'SELECT password_hash FROM app_user WHERE email = $1',
        [email],
      )
      expect(row.password_hash).toBeNull()

      // Aunque el correo de Google cambie, el subject identifica la misma cuenta.
      testApp.google.profiles.set('nuevo', profile('sub-nuevo', uniqueEmail('google')))
      const second = await http()
        .post('/v1/auth/google')
        .send({ credential: 'google:nuevo' })
        .expect(200)
      expect(second.body).toMatchObject({ created: false, user: { id: first.body.user.id } })
    })

    it('vincula un cliente existente por correo', async () => {
      const session = await register()
      testApp.google.profiles.set('vincular', profile('sub-vincular', session.user.email))
      const response = await http()
        .post('/v1/auth/google')
        .send({ credential: 'google:vincular' })
        .expect(200)
      expect(response.body).toMatchObject({ created: false, user: { id: session.user.id } })
      const identities = await sql<unknown[]>(
        `SELECT 1 FROM user_identity WHERE user_id = $1 AND provider = 'GOOGLE' AND provider_subject = 'sub-vincular'`,
        [session.user.id],
      )
      expect(identities).toHaveLength(1)
      // La contraseña sigue funcionando (inconsistencia 15).
      await http()
        .post('/v1/auth/login')
        .send({ email: session.user.email, password: PASSWORD })
        .expect(200)
    })

    it.each(['RESTAURANT', 'COURIER', 'SUPERADMIN'])('rechaza el rol %s (RN-01)', async (role) => {
      const session = await register()
      await sql('UPDATE app_user SET role = $1 WHERE id = $2', [role, session.user.id])
      testApp.google.profiles.set(`rol-${role}`, profile(`sub-${role}`, session.user.email))
      const response = await http()
        .post('/v1/auth/google')
        .send({ credential: `google:rol-${role}` })
        .expect(403)
      expect(response.body).toEqual({
        statusCode: 403,
        code: 'GOOGLE_ROLE_NOT_ALLOWED',
        message:
          'Este correo pertenece a un usuario especial. Restaurantes, domiciliarios y administradores no ingresan con Google.',
      })
      const identities = await sql<unknown[]>('SELECT 1 FROM user_identity WHERE user_id = $1', [
        session.user.id,
      ])
      expect(identities).toHaveLength(0)
    })

    it('rechaza un cliente inactivo, un correo sin verificar y un token inválido', async () => {
      const session = await register()
      await sql('UPDATE app_user SET active = false WHERE id = $1', [session.user.id])
      testApp.google.profiles.set('inactivo', profile('sub-inactivo', session.user.email))
      const inactive = await http()
        .post('/v1/auth/google')
        .send({ credential: 'google:inactivo' })
        .expect(403)
      expect(inactive.body.code).toBe('ACCOUNT_INACTIVE')

      testApp.google.profiles.set(
        'sin-verificar',
        profile('sub-x', uniqueEmail(), { emailVerified: false }),
      )
      const unverified = await http()
        .post('/v1/auth/google')
        .send({ credential: 'google:sin-verificar' })
        .expect(401)
      expect(unverified.body).toMatchObject({
        code: 'GOOGLE_EMAIL_NOT_VERIFIED',
        message: 'La cuenta de Google no tiene un correo verificado.',
      })

      const invalid = await http()
        .post('/v1/auth/google')
        .send({ credential: 'basura' })
        .expect(401)
      expect(invalid.body).toMatchObject({
        code: 'GOOGLE_TOKEN_INVALID',
        message: 'No fue posible validar la cuenta con Google. Intenta nuevamente.',
      })

      const empty = await http().post('/v1/auth/google').send({ credential: '' }).expect(400)
      expect(empty.body.details).toEqual([
        { field: 'credential', messages: ['Google no entregó una credencial válida.'] },
      ])
    })
  })

  describe('POST /v1/admin/users/invitations', () => {
    const invitation = (email = uniqueEmail('proveedor')) => ({
      email,
      fullName: 'Cocina de Prueba',
      role: 'RESTAURANT',
    })

    it('exige sesión y rol SUPERADMIN', async () => {
      await http().post('/v1/admin/users/invitations').send(invitation()).expect(401)
      const customer = await register()
      const forbidden = await http()
        .post('/v1/admin/users/invitations')
        .auth(customer.accessToken, { type: 'bearer' })
        .send(invitation())
        .expect(403)
      expect(forbidden.body).toEqual({
        statusCode: 403,
        code: 'FORBIDDEN',
        message: 'No tienes permiso para realizar esta acción.',
      })
    })

    it('crea la cuenta sin contraseña utilizable y el enlace permite activarla', async () => {
      const admin = await createSuperadmin()
      const body = invitation()
      const created = await http()
        .post('/v1/admin/users/invitations')
        .auth(admin.accessToken, { type: 'bearer' })
        .send(body)
        .expect(201)
      expect(created.body).toMatchObject({ email: body.email, role: 'RESTAURANT', active: true })

      const mail = testApp.mail.invitations.at(-1)!
      expect(mail).toMatchObject({ to: body.email, role: 'RESTAURANT' })
      expect(mail.link).toMatch(/\/activar-cuenta\?token=/)
      await http()
        .post('/v1/auth/login')
        .send({ email: body.email, password: PASSWORD })
        .expect(401)

      await http()
        .post('/v1/auth/password/reset')
        .send({ token: tokenFromLink(mail.link), password: 'ClaveProveedor1' })
        .expect(204)
      const login = await http()
        .post('/v1/auth/login')
        .send({ email: body.email, password: 'ClaveProveedor1' })
        .expect(200)
      expect(login.body.user.role).toBe('RESTAURANT')
    })

    it('solo invita RESTAURANT o COURIER y no repite correos', async () => {
      const admin = await createSuperadmin()
      for (const role of ['CUSTOMER', 'SUPERADMIN']) {
        await http()
          .post('/v1/admin/users/invitations')
          .auth(admin.accessToken, { type: 'bearer' })
          .send({ ...invitation(), role })
          .expect(400)
      }
      const existing = await register()
      const duplicate = await http()
        .post('/v1/admin/users/invitations')
        .auth(admin.accessToken, { type: 'bearer' })
        .send({ ...invitation(existing.user.email), role: 'COURIER' })
        .expect(409)
      expect(duplicate.body.code).toBe('EMAIL_TAKEN')
    })
  })
})
