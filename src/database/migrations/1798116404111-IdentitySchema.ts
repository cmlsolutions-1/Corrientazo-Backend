import { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * Generada con `npm run migration:generate` (Fase 1, identidad) y revisada contra
 * docs/database/schema.sql §2: tipos, defaults, PK, UNIQUE, CHECK, índices parciales y FK con
 * ON DELETE CASCADE coinciden. No se modificó el SQL generado.
 */
export class IdentitySchema1798116404111 implements MigrationInterface {
  name = 'IdentitySchema1798116404111'

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "app_user" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "email" citext NOT NULL, "password_hash" character varying(255), "full_name" character varying(120) NOT NULL, "role" character varying(20) NOT NULL, "avatar_url" character varying(500), "active" boolean NOT NULL DEFAULT true, "last_login_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "uq_app_user_id_role" UNIQUE ("id", "role"), CONSTRAINT "uq_app_user_email" UNIQUE ("email"), CONSTRAINT "ck_app_user_credentials" CHECK (password_hash IS NOT NULL OR role = 'CUSTOMER'), CONSTRAINT "ck_app_user_full_name" CHECK (char_length(btrim(full_name)) >= 3), CONSTRAINT "ck_app_user_role" CHECK (role IN ('CUSTOMER', 'RESTAURANT', 'COURIER', 'SUPERADMIN')), CONSTRAINT "app_user_pkey" PRIMARY KEY ("id"))`,
    )
    await queryRunner.query(
      `CREATE TABLE "auth_refresh_token" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "user_id" uuid NOT NULL, "token_hash" character(64) NOT NULL, "expires_at" TIMESTAMP WITH TIME ZONE NOT NULL, "revoked_at" TIMESTAMP WITH TIME ZONE, "user_agent" character varying(300), "ip_address" inet, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "uq_auth_refresh_token_hash" UNIQUE ("token_hash"), CONSTRAINT "auth_refresh_token_pkey" PRIMARY KEY ("id"))`,
    )
    await queryRunner.query(
      `CREATE INDEX "ix_auth_refresh_token_user" ON "auth_refresh_token"  ("user_id") WHERE revoked_at IS NULL`,
    )
    await queryRunner.query(
      `CREATE TABLE "user_identity" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "user_id" uuid NOT NULL, "provider" character varying(20) NOT NULL, "provider_subject" character varying(255) NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "uq_user_identity_user" UNIQUE ("user_id", "provider"), CONSTRAINT "uq_user_identity_subject" UNIQUE ("provider", "provider_subject"), CONSTRAINT "ck_user_identity_provider" CHECK (provider IN ('GOOGLE')), CONSTRAINT "user_identity_pkey" PRIMARY KEY ("id"))`,
    )
    await queryRunner.query(
      `CREATE TABLE "password_reset_token" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "user_id" uuid NOT NULL, "token_hash" character(64) NOT NULL, "expires_at" TIMESTAMP WITH TIME ZONE NOT NULL, "used_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "uq_password_reset_token_hash" UNIQUE ("token_hash"), CONSTRAINT "password_reset_token_pkey" PRIMARY KEY ("id"))`,
    )
    await queryRunner.query(
      `CREATE INDEX "ix_password_reset_token_user" ON "password_reset_token"  ("user_id") WHERE used_at IS NULL`,
    )
    await queryRunner.query(
      `ALTER TABLE "auth_refresh_token" ADD CONSTRAINT "auth_refresh_token_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "app_user"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "user_identity" ADD CONSTRAINT "user_identity_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "app_user"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    )
    await queryRunner.query(
      `ALTER TABLE "password_reset_token" ADD CONSTRAINT "password_reset_token_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "app_user"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    )
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "password_reset_token" DROP CONSTRAINT "password_reset_token_user_id_fkey"`,
    )
    await queryRunner.query(
      `ALTER TABLE "user_identity" DROP CONSTRAINT "user_identity_user_id_fkey"`,
    )
    await queryRunner.query(
      `ALTER TABLE "auth_refresh_token" DROP CONSTRAINT "auth_refresh_token_user_id_fkey"`,
    )
    await queryRunner.query(`DROP INDEX "public"."ix_password_reset_token_user"`)
    await queryRunner.query(`DROP TABLE "password_reset_token"`)
    await queryRunner.query(`DROP TABLE "user_identity"`)
    await queryRunner.query(`DROP INDEX "public"."ix_auth_refresh_token_user"`)
    await queryRunner.query(`DROP TABLE "auth_refresh_token"`)
    await queryRunner.query(`DROP TABLE "app_user"`)
  }
}
