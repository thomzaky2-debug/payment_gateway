-- Additive: the detector reports whether notification access is actually granted.
ALTER TABLE "DetectorDevice" ADD COLUMN "listenerEnabled" BOOLEAN;
