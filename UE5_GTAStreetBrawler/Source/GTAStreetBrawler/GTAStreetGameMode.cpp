#include "GTAStreetGameMode.h"
#include "Kismet/GameplayStatics.h"
#include "Engine/World.h"

AGTAStreetGameMode::AGTAStreetGameMode()
{
	PrimaryActorTick.bCanEverTick = true;
}

void AGTAStreetGameMode::BeginPlay()
{
	Super::BeginPlay();
	SpawnNextWave();
}

void AGTAStreetGameMode::Tick(float DeltaSeconds)
{
	Super::Tick(DeltaSeconds);

	int32 AliveCount = 0;
	for (int32 i = ActiveBots.Num() - 1; i >= 0; --i)
	{
		if (!ActiveBots[i] || ActiveBots[i]->CombatState == ECombatState::DeadRagdoll)
		{
			ActiveBots.RemoveAt(i);
			TotalKills++;
		}
		else
		{
			AliveCount++;
		}
	}

	if (AliveCount == 0)
	{
		CurrentWave++;
		WantedStars = FMath::Clamp((CurrentWave + 1) / 2, 1, 5);
		SpawnNextWave();
	}
}

void AGTAStreetGameMode::SpawnNextWave()
{
	if (!EnemyBotClass) return;

	const int32 NumBots = FMath::Min(10, 2 + CurrentWave);
	for (int32 i = 0; i < NumBots; ++i)
	{
		const float Angle = (float(i) / float(NumBots)) * TWO_PI;
		const FVector SpawnLoc(FMath::Cos(Angle) * 1100.0f, FMath::Sin(Angle) * 1100.0f, 95.0f);
		const FRotator SpawnRot(0.0f, FMath::RadiansToDegrees(Angle) + 180.0f, 0.0f);

		FActorSpawnParameters Params;
		Params.SpawnCollisionHandlingOverride = ESpawnActorCollisionHandlingMethod::AdjustIfPossibleButAlwaysSpawn;

		if (AGTABrawlerCharacter* Bot = GetWorld()->SpawnActor<AGTABrawlerCharacter>(EnemyBotClass, SpawnLoc, SpawnRot, Params))
		{
			Bot->MaxHealth = 90.0f + CurrentWave * 15.0f;
			Bot->CurrentHealth = Bot->MaxHealth;
			ActiveBots.Add(Bot);
		}
	}
}
