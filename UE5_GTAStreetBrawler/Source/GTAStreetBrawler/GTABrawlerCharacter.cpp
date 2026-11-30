#include "GTABrawlerCharacter.h"
#include "Components/CapsuleComponent.h"
#include "Components/SkeletalMeshComponent.h"
#include "GameFramework/CharacterMovementComponent.h"
#include "Kismet/GameplayStatics.h"
#include "Engine/World.h"

AGTABrawlerCharacter::AGTABrawlerCharacter()
{
	PrimaryActorTick.bCanEverTick = true;

	// Create Chaos Physical Animation component for GTA V Euphoria-style active muscle response
	PhysicalAnimation = CreateDefaultSubobject<UPhysicalAnimationComponent>(TEXT("ChaosPhysicalAnimation"));

	GetCharacterMovement()->bOrientRotationToMovement = true;
	GetCharacterMovement()->RotationRate = FRotator(0.0f, 640.0f, 0.0f);
	GetCharacterMovement()->MaxWalkSpeed = 520.0f;
}

void AGTABrawlerCharacter::BeginPlay()
{
	Super::BeginPlay();
	CurrentHealth = MaxHealth;
	CurrentStamina = MaxStamina;

	if (USkeletalMeshComponent* MeshComp = GetMesh())
	{
		PhysicalAnimation->SetSkeletalMeshComponent(MeshComp);

		// Configure Chaos Physical Animation profile for upper-body impact realism
		FPhysicalAnimationData MuscleProfile;
		MuscleProfile.bIsLocalSimulation = false;
		MuscleProfile.OrientationStrength = 850.0f;
		MuscleProfile.AngularVelocityStrength = 95.0f;
		MuscleProfile.PositionStrength = 850.0f;
		MuscleProfile.VelocityStrength = 95.0f;

		PhysicalAnimation->ApplyPhysicalAnimationSettingsBelow(TEXT("spine_01"), MuscleProfile, true);
		MeshComp->SetAllBodiesBelowSimulatePhysics(TEXT("spine_01"), true, false);
		MeshComp->SetAllBodiesBelowPhysicsBlendWeight(TEXT("spine_01"), 0.18f, false, true);
	}
}

void AGTABrawlerCharacter::Tick(float DeltaTime)
{
	Super::Tick(DeltaTime);

	if (CombatState == ECombatState::Idle || CombatState == ECombatState::Moving)
	{
		CurrentStamina = FMath::Min(MaxStamina, CurrentStamina + DeltaTime * 22.0f);
	}

	if (bRageActive)
	{
		RageMeter = FMath::Max(0.0f, RageMeter - DeltaTime * 18.0f);
		if (RageMeter <= 0.0f)
		{
			bRageActive = false;
			UGameplayStatics::SetGlobalTimeDilation(GetWorld(), 1.0f);
		}
	}
}

void AGTABrawlerCharacter::PerformLightComboAttack()
{
	if (CombatState == ECombatState::DeadRagdoll || CombatState == ECombatState::KnockedDown || CurrentStamina < 8.0f)
		return;

	const float Now = GetWorld()->GetTimeSeconds();
	if (Now - LastAttackTime > 1.2f)
	{
		ComboIndex = 0;
	}

	LastAttackTime = Now;
	CurrentStamina -= 8.0f;
	CombatState = ECombatState::Attacking;

	if (ComboPunchMontages.Num() > 0)
	{
		UAnimMontage* Montage = ComboPunchMontages[ComboIndex % ComboPunchMontages.Num()];
		if (Montage)
		{
			PlayAnimMontage(Montage, 1.1f);
		}
	}

	const FName LimbSocket = (ComboIndex % 2 == 0) ? TEXT("hand_l") : TEXT("hand_r");
	const float Damage = (ComboIndex == 2) ? 28.0f : 16.0f;
	const float Knockback = (ComboIndex == 2) ? 650.0f : 320.0f;

	ExecuteSocketSphereTrace(LimbSocket, Damage, Knockback, ComboIndex == 2);
	ComboIndex = (ComboIndex + 1) % 3;
}

void AGTABrawlerCharacter::PerformHeavyKickAttack()
{
	if (CombatState == ECombatState::DeadRagdoll || CurrentStamina < 18.0f)
		return;

	CurrentStamina -= 18.0f;
	CombatState = ECombatState::Attacking;

	if (HeavyKickMontage)
	{
		PlayAnimMontage(HeavyKickMontage, 1.0f);
	}

	ExecuteSocketSphereTrace(TEXT("foot_r"), 34.0f, 880.0f, true);
}

void AGTABrawlerCharacter::StartBlock()
{
	if (CombatState == ECombatState::Idle || CombatState == ECombatState::Moving)
	{
		CombatState = ECombatState::Blocking;
		BlockStartTime = GetWorld()->GetTimeSeconds();
	}
}

void AGTABrawlerCharacter::StopBlock()
{
	if (CombatState == ECombatState::Blocking)
	{
		CombatState = ECombatState::Idle;
	}
}

void AGTABrawlerCharacter::ActivateTrevorRage()
{
	if (!bRageActive && RageMeter >= 30.0f)
	{
		bRageActive = true;
		UGameplayStatics::SetGlobalTimeDilation(GetWorld(), 0.55f);
	}
}

void AGTABrawlerCharacter::ExecuteSocketSphereTrace(FName LimbSocketName, float BaseDamage, float KnockbackForce, bool bGuardBreak)
{
	FVector Start = GetMesh()->GetSocketLocation(LimbSocketName);
	FVector End = Start + GetActorForwardVector() * 145.0f;

	FCollisionQueryParams Params;
	Params.AddIgnoredActor(this);

	FHitResult Hit;
	const bool bHit = GetWorld()->SweepSingleByChannel(
		Hit,
		Start,
		End,
		FQuat::Identity,
		ECC_Pawn,
		FCollisionShape::MakeSphere(38.0f),
		Params
	);

	if (bHit)
	{
		if (AGTABrawlerCharacter* Victim = Cast<AGTABrawlerCharacter>(Hit.GetActor()))
		{
			const float FinalDamage = bRageActive ? BaseDamage * 1.65f : BaseDamage;
			const FVector Impulse = GetActorForwardVector() * KnockbackForce;
			Victim->ApplyBoneHitReaction(Hit.ImpactPoint, Impulse, Hit.BoneName, FinalDamage, bGuardBreak);
		}
	}
}

void AGTABrawlerCharacter::ApplyBoneHitReaction(FVector HitLocation, FVector HitImpulse, FName HitBoneName, float DamageAmount, bool bGuardBreak)
{
	if (CombatState == ECombatState::DeadRagdoll)
		return;

	// Perfect Parry / Block check
	if (CombatState == ECombatState::Blocking && !bGuardBreak)
	{
		const float TimeHeld = GetWorld()->GetTimeSeconds() - BlockStartTime;
		const bool bPerfectCounter = TimeHeld <= 0.22f;
		if (!bPerfectCounter)
		{
			CurrentHealth = FMath::Max(1.0f, CurrentHealth - DamageAmount * 0.2f);
		}
		return;
	}

	CurrentHealth = FMath::Max(0.0f, CurrentHealth - DamageAmount);

	// Chaos Physical Animation impulse on exact struck bone (head, spine_03, clavicle_l, etc.)
	if (USkeletalMeshComponent* MeshComp = GetMesh())
	{
		const FName TargetBone = (HitBoneName != NAME_None) ? HitBoneName : TEXT("spine_03");
		MeshComp->SetAllBodiesBelowPhysicsBlendWeight(TEXT("spine_01"), 0.68f, false, true);
		MeshComp->AddImpulseAtLocation(HitImpulse * 12.0f, HitLocation, TargetBone);
	}

	if (CurrentHealth <= 0.0f)
	{
		EnterFullChaosRagdoll(HitImpulse * 28.0f, HitBoneName);
	}
	else
	{
		CombatState = ECombatState::HitStun;
		LaunchCharacter(HitImpulse * 0.65f + FVector(0, 0, 120.0f), true, false);
	}
}

void AGTABrawlerCharacter::EnterFullChaosRagdoll(FVector KillingImpulse, FName HitBoneName)
{
	CombatState = ECombatState::DeadRagdoll;

	GetCapsuleComponent()->SetCollisionEnabled(ECollisionEnabled::NoCollision);
	GetCharacterMovement()->DisableMovement();

	if (USkeletalMeshComponent* MeshComp = GetMesh())
	{
		MeshComp->SetCollisionProfileName(TEXT("Ragdoll"));
		MeshComp->SetAllBodiesSimulatePhysics(true);
		MeshComp->SetSimulatePhysics(true);
		MeshComp->WakeAllRigidBodies();
		MeshComp->bBlendPhysics = true;

		const FName TargetBone = (HitBoneName != NAME_None) ? HitBoneName : TEXT("pelvis");
		MeshComp->AddImpulse(KillingImpulse, TargetBone, true);
	}
}
