-- Persistent, retryable payment-email idempotency for HitPay webhook delivery.
SET XACT_ABORT ON;
BEGIN TRANSACTION;

IF OBJECT_ID('dbo.member_payment_email_notifications', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.member_payment_email_notifications (
    id bigint IDENTITY(1,1) NOT NULL CONSTRAINT PK_member_payment_email_notifications PRIMARY KEY,
    workspace_id nvarchar(128) NOT NULL,
    invoice_no nvarchar(128) NOT NULL,
    notification_type nvarchar(64) NOT NULL,
    status nvarchar(16) NOT NULL CONSTRAINT CK_member_payment_email_notifications_status CHECK (status IN ('PENDING','SENDING','SENT','FAILED')),
    attempts int NOT NULL CONSTRAINT DF_member_payment_email_notifications_attempts DEFAULT 0,
    last_error nvarchar(1000) NULL,
    created_at datetime2 NOT NULL,
    updated_at datetime2 NOT NULL,
    sent_at datetime2 NULL,
    CONSTRAINT UQ_member_payment_email_notifications_payment_type UNIQUE (workspace_id, invoice_no, notification_type)
  );
END;

COMMIT TRANSACTION;
