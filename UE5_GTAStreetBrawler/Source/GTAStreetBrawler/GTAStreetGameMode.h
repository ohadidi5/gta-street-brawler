#pragma once

#include "CoreMinimal.h"
#include "GameFramework/GameModeBase.h"
#include "GTABrawlerCharacter.h"
#include "GTAStreetGameMode.generated.h"

/**
 * Unreal Engine 5 Survival Wave GameMode for Los Santos Street Brawler.
 * Continuously spawns escalating waves of AI brawlers until the player is WASTED.
 */
UCLASS()
class GTASTREETBRAWLER_API AGTAStreetGameMode : public AGameModeBase
{
	GENERATED_BODY()

public:
	AGTAStreetGameMode();

	virtual void BeginPlay() override;
	virtual void Tick(float DeltaSeconds) override;

	UPROPERTY(EditDefaultsOnly, Category = "Waves")
	TSubclassOf<AGTABrawlerCharacter> EnemyBotClass;

	UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category = "Waves")
	int32 CurrentWave = 1;

	UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category = "Waves")
	int32 TotalKills = 0;

	UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category = "Waves")
	int32 WantedStars = 1;

	UFUNCTION(BlueprintCallable, Category = "Waves")
	void SpawnNextWave();

private:
	UPROPERTY()
	TArray<AGTABrawlerCharacter*> ActiveBots;
};
