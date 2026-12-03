-- Existing imported collections already have personal decks.
ALTER TABLE product.profiles ADD COLUMN onboarding_completed boolean NOT NULL DEFAULT false;
UPDATE product.profiles p SET onboarding_completed=true
WHERE EXISTS (SELECT 1 FROM product.decks d WHERE d.user_id=p.user_id);
