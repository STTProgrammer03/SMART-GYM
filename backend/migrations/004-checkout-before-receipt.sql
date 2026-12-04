SET XACT_ABORT ON;
BEGIN TRANSACTION;

-- HitPay needs a request before it can create a checkout.
IF EXISTS (
    SELECT 1 FROM sys.columns
    WHERE object_id = OBJECT_ID(N'dbo.member_app_requests')
      AND name = N'receipt_key' AND is_nullable = 0
)
    ALTER TABLE dbo.member_app_requests ALTER COLUMN receipt_key nvarchar(512) NULL;

-- Replace the older rule which required a receipt before starting renewal.
IF OBJECT_ID(N'dbo.CK_member_app_requests_renew_details', N'C') IS NOT NULL
    ALTER TABLE dbo.member_app_requests DROP CONSTRAINT CK_member_app_requests_renew_details;

ALTER TABLE dbo.member_app_requests WITH CHECK ADD CONSTRAINT CK_member_app_requests_renew_details
    CHECK (kind <> 'RENEW' OR plan_id IS NOT NULL);

COMMIT TRANSACTION;
