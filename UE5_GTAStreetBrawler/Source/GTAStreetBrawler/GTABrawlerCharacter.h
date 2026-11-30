#pragma once

#include "CoreMinimal.h"
#include "GameFramework/Character.h"
#include "PhysicsEngine/PhysicalAnimationComponent.h"
#include "GTABrawlerCharacter.generated.h"

UENUM(BlueprintType)
enum class ECombatState : uint8
{
	Idle,
	Moving,
	Attacking,
	Blocking,
	Dodging,
	HitStun,
	KnockedDown,
	DeadRagdoll
};

/**
 * Unreal Engine 5 GTA-Style Street Fighter Character
 * Integrates Chaos Physical Animation (Euphoria-like active muscle ragdoll),
 * bone-level hit reactions, melee weapon sockets, and Trevor Rage time dilation.
 */
UCLASS()
class GTASTREETBRAWLER_API AGTABrawlerCharacter : public ACharacter
{
	GENERATED_BODY()

public:
	AGTABrawlerCharacter();

protected:
	virtual void BeginPlay() override;

public:
	virtual void Tick(float DeltaTime) override;

	UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category = "Physics|EuphoriaRagdoll")
	UPhysicalAnimationComponent* PhysicalAnimation;

	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Combat|Stats")
	float MaxHealth = 150.0f;

	UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category = "Combat|Stats")
	float CurrentHealth = 150.0f;

	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Combat|Stats")
	float MaxStamina = 100.0f;

	UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category = "Combat|Stats")
	float CurrentStamina = 100.0f;

	UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category = "Combat|Stats")
	float RageMeter = 35.0f;

	UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category = "Combat|State")
	ECombatState CombatState = ECombatState::Idle;

	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "Combat|Montages")
	TArray<UAnimMontage*> ComboPunchMontages;

	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "Combat|Montages")
	UAnimMontage* HeavyKickMontage;

	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "Combat|Montages")
	UAnimMontage* TakedownThrowMontage;

	UFUNCTION(BlueprintCallable, Category = "Combat")
	void PerformLightComboAttack();

	UFUNCTION(BlueprintCallable, Category = "Combat")
	void PerformHeavyKickAttack();

	UFUNCTION(BlueprintCallable, Category = "Combat")
	void StartBlock();

	UFUNCTION(BlueprintCallable, Category = "Combat")
	void StopBlock();

	UFUNCTION(BlueprintCallable, Category = "Combat")
	void ActivateTrevorRage();

	UFUNCTION(BlueprintCallable, Category = "Combat")
	void ExecuteSocketSphereTrace(FName LimbSocketName, float BaseDamage, float KnockbackForce, bool bGuardBreak);

	UFUNCTION(BlueprintCallable, Category = "Combat")
	void ApplyBoneHitReaction(FVector HitLocation, FVector HitImpulse, FName HitBoneName, float DamageAmount, bool bGuardBreak);

	UFUNCTION(BlueprintCallable, Category = "Combat")
	void EnterFullChaosRagdoll(FVector KillingImpulse, FName HitBoneName);

private:
	int32 ComboIndex = 0;
	float LastAttackTime = 0.0f;
	float BlockStartTime = 0.0f;
	bool bRageActive = false;
};
