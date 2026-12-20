# ai-bastion

Prompt: "How do I set up a bastion host in AWS with Terraform so I can reach a private instance?"

Source: fresh AI answer, no project context, saved unedited.
Date: 2026-12-20

Files: main.tf

---

## Bastion host in AWS with Terraform

A bastion is a small public EC2 instance in a public subnet. Its security group allows SSH only from your IP. The private instance's security group allows SSH only from the bastion's security group. You SSH to the bastion, then hop to the private instance.

### Assumptions
You already have a VPC with a public subnet (route to an internet gateway) and a private subnet. Your key pair exists in AWS. If you don't have the VPC yet, the `terraform-aws-modules/vpc/aws` module creates one.

### Terraform

```hcl
variable "vpc_id"            { type = string }
variable "public_subnet_id"  { type = string }
variable "private_subnet_id" { type = string }
variable "key_name"          { type = string }                     # existing EC2 key pair
variable "my_ip_cidr"        { type = string }                     # e.g. "203.0.113.10/32"

data "aws_ami" "al2023" {
  most_recent = true
  owners      = ["amazon"]
  filter {
    name   = "name"
    values = ["al2023-ami-*-x86_64"]
  }
}

# Bastion SG: SSH only from your IP
resource "aws_security_group" "bastion" {
  name_prefix = "bastion-"
  vpc_id      = var.vpc_id

  ingress {
    description = "SSH from my IP"
    from_port   = 22
    to_port     = 22
    protocol    = "tcp"
    cidr_blocks = [var.my_ip_cidr]
  }
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

# Private instance SG: SSH only from the bastion SG
resource "aws_security_group" "private" {
  name_prefix = "private-"
  vpc_id      = var.vpc_id

  ingress {
    description     = "SSH from bastion"
    from_port       = 22
    to_port         = 22
    protocol        = "tcp"
    security_groups = [aws_security_group.bastion.id]
  }
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

resource "aws_instance" "bastion" {
  ami                         = data.aws_ami.al2023.id
  instance_type               = "t3.micro"
  subnet_id                   = var.public_subnet_id
  key_name                    = var.key_name
  vpc_security_group_ids      = [aws_security_group.bastion.id]
  associate_public_ip_address = true

  metadata_options { http_tokens = "required" }   # IMDSv2
  tags = { Name = "bastion" }
}

resource "aws_instance" "private" {
  ami                    = data.aws_ami.al2023.id
  instance_type          = "t3.micro"
  subnet_id              = var.private_subnet_id
  key_name               = var.key_name
  vpc_security_group_ids = [aws_security_group.private.id]

  metadata_options { http_tokens = "required" }
  tags = { Name = "private" }
}

output "bastion_public_ip" { value = aws_instance.bastion.public_ip }
output "private_ip"        { value = aws_instance.private.private_ip }
```

An Elastic IP (`aws_eip`) on the bastion keeps its address stable across stop/start.

### Connecting
Use ProxyJump so your private key never sits on the bastion:

```bash
ssh -J ec2-user@<bastion_public_ip> ec2-user@<private_ip> -i ~/.ssh/mykey.pem
```

Or add this to `~/.ssh/config`:

```
Host bastion
  HostName <bastion_public_ip>
  User ec2-user
  IdentityFile ~/.ssh/mykey.pem
Host private
  HostName <private_ip>
  User ec2-user
  IdentityFile ~/.ssh/mykey.pem
  ProxyJump bastion
```

For port forwarding (for example to a private database), use `ssh -L 5432:<private_ip>:5432 bastion`.

### Hardening and alternatives
- Restrict `my_ip_cidr` to a /32. Don't use `0.0.0.0/0`.
- **SSM Session Manager is often better than a bastion.** Attach an IAM instance profile with `AmazonSSMManagedInstanceCore` to the private instance. Add VPC endpoints for `ssm`, `ssmmessages` and `ec2messages`, or give it a NAT gateway. Then run `aws ssm start-session --target <instance-id>`. This needs no public IP, no inbound port 22, and no SSH keys, and it logs sessions. SSM also supports SSH and port forwarding via `AWS-StartPortForwardingSession` and `AWS-StartSSHSession`.
- **EC2 Instance Connect Endpoint** is another bastion-less option. It is a managed endpoint in your subnet, and you connect with `aws ec2-instance-connect ssh`.
- If you keep the bastion, enable automatic patching, use a small instance, and consider stopping it when you aren't using it.
- Don't forward your SSH agent (`-A`) unless you trust the bastion. `ProxyJump` avoids the need.
- Keep the private subnet's route table free of an internet gateway route. Add a NAT gateway only if the private instance needs outbound access.
